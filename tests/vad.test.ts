import { describe, expect, it } from 'vitest'
import { Segmenter } from '../src/vad'

function pcm(samples: number, amp: number): Uint8Array {
  const a = new Int16Array(samples).fill(amp)
  return new Uint8Array(a.buffer)
}

describe('Segmenter', () => {
  it('cuts an utterance when silence follows speech', () => {
    const out: Int16Array[] = []
    const seg = new Segmenter((u) => out.push(u), { endSilenceMs: 200, minSpeechMs: 60, preRollMs: 50, minRms: 500 })
    seg.push(pcm(1600, 3000))
    expect(seg.isSpeaking).toBe(true)
    seg.push(pcm(4000, 0))
    expect(out.length).toBe(1)
    expect(out[0].length).toBeGreaterThanOrEqual(1600)
    expect(seg.isSpeaking).toBe(false)
  })

  it('ignores quiet noise', () => {
    const out: Int16Array[] = []
    const seg = new Segmenter((u) => out.push(u), { minRms: 500 })
    for (let i = 0; i < 10; i++) seg.push(pcm(800, 50))
    expect(out.length).toBe(0)
  })

  it('flush sends speech in progress', () => {
    const out: Int16Array[] = []
    const seg = new Segmenter((u) => out.push(u), { minSpeechMs: 60, endSilenceMs: 5000, minRms: 500 })
    seg.push(pcm(1600, 3000))
    seg.flush()
    expect(out.length).toBe(1)
  })
})
