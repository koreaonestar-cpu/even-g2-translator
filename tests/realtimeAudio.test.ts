import { describe, expect, it } from 'vitest'
import { Pcm16Upsampler, RealtimeSpeechGate } from '../src/realtimeAudio'

function pcm(samples: number, amp: number): Uint8Array {
  const a = new Int16Array(samples).fill(amp)
  return new Uint8Array(a.buffer)
}

describe('Pcm16Upsampler (16 kHz → 24 kHz)', () => {
  it('produces exactly 1.5× the samples across streamed chunks after flush', () => {
    const up = new Pcm16Upsampler()
    const out: number[] = []
    out.push(...up.push(new Int16Array(1600).fill(1000)))
    out.push(...up.push(new Int16Array(1600).fill(1000)))
    out.push(...up.flush())
    expect(out).toHaveLength(4800)
    expect(out.every((v) => Math.abs(v - 1000) <= 1)).toBe(true)
  })

  it('interpolates linearly between input samples', () => {
    const up = new Pcm16Upsampler()
    const out = [...up.push(Int16Array.from([0, 3000, 6000, 0])), ...up.flush()]
    // t = 2j/3 → 0, 2/3, 4/3, 2, 8/3, 10/3
    expect(out).toEqual([0, 2000, 4000, 6000, 2000, 0])
  })

  it('outputs 1.5n samples for an odd-sized chunk too', () => {
    const up = new Pcm16Upsampler()
    const out = [...up.push(new Int16Array(1601).fill(500)), ...up.flush()]
    expect(out).toHaveLength(Math.round(1601 * 1.5))
  })

  it('reset drops the carry-over state', () => {
    const up = new Pcm16Upsampler()
    up.push(new Int16Array(7).fill(200))
    up.reset()
    const out = [...up.push(Int16Array.from([0, 300])), ...up.flush()]
    expect(out[0]).toBe(0)
    expect(out).toHaveLength(3)
  })
})

describe('RealtimeSpeechGate', () => {
  it('streams audio in real time while speaking, starting after minSpeech with pre-roll', () => {
    const gate = new RealtimeSpeechGate({ minSpeechMs: 100, preRollMs: 100, tailMs: 300, minRms: 500 })
    const emitted: Int16Array[] = []
    const emit = (c: Int16Array) => emitted.push(c)

    // 100 ms of quiet pre-roll (4 × 25 ms)
    for (let i = 0; i < 4; i++) gate.push(pcm(400, 0), emit)
    expect(emitted).toHaveLength(0)
    expect(gate.isActive).toBe(false)

    // first 50 ms of speech is held back until minSpeech (100 ms) is reached
    gate.push(pcm(800, 3000), emit)
    expect(emitted).toHaveLength(0)
    expect(gate.isActive).toBe(false)
    gate.push(pcm(800, 3000), emit)
    expect(gate.isActive).toBe(true)
    expect(emitted).toHaveLength(6) // 4 pre-roll chunks + 2 speech chunks
    expect(emitted.reduce((n, c) => n + c.length, 0)).toBe(4 * 400 + 2 * 800)

    // while speaking every chunk goes out immediately
    gate.push(pcm(800, 3000), emit)
    expect(emitted).toHaveLength(7)

    // trailing silence is streamed so the server VAD can close the turn (400 ms)
    for (let i = 0; i < 4; i++) gate.push(pcm(400, 0), emit) // 100 ms
    expect(gate.isActive).toBe(true)
    for (let i = 0; i < 8; i++) gate.push(pcm(400, 0), emit) // +200 ms = 300 ms tail
    expect(gate.isActive).toBe(false)
    // further silence is not streamed
    const count = emitted.length
    gate.push(pcm(400, 0), emit)
    expect(emitted).toHaveLength(count)
  })

  it('drops short loud clicks that never reach minSpeech', () => {
    const gate = new RealtimeSpeechGate({ minSpeechMs: 150, minRms: 500 })
    const emitted: Int16Array[] = []
    const emit = (c: Int16Array) => emitted.push(c)
    gate.push(pcm(1600, 3000), emit) // 100 ms click
    gate.push(pcm(1600, 0), emit)
    expect(gate.isActive).toBe(false)
    expect(emitted).toHaveLength(0)
  })

  it('reset stops an utterance in progress (used when pausing)', () => {
    const gate = new RealtimeSpeechGate({ minSpeechMs: 60, minRms: 500 })
    const emitted: Int16Array[] = []
    gate.push(pcm(1600, 3000), (c) => emitted.push(c))
    expect(gate.isActive).toBe(true)
    const count = emitted.length
    gate.reset()
    expect(gate.isActive).toBe(false)
    gate.push(pcm(1600, 0), (c) => emitted.push(c))
    expect(emitted).toHaveLength(count)
  })
})
