// Audio helpers for the OpenAI Realtime WebSocket path.
//
// The glasses / phone microphone delivers 16 kHz PCM16 mono. OpenAI's Realtime
// API only accepts 24 kHz PCM16 (`audio/pcm`, rate 24000), so every chunk is
// upsampled 16k → 24k (3:2) before it is base64-encoded into
// `input_audio_buffer.append`.
//
// `RealtimeSpeechGate` keeps the stream quiet while nobody is talking: audio is
// only appended while an utterance is in progress (with a short pre-roll and
// enough trailing silence for the server VAD to close the turn). That keeps
// audio-token usage low and mirrors the "발화 중 실시간 전송" behaviour.

import { pcmToInt16 } from './vad'

export const MIC_SAMPLE_RATE = 16000
export const REALTIME_SAMPLE_RATE = 24000

function rms(samples: Int16Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

/**
 * Streaming PCM16 upsampler: 16 kHz → 24 kHz with linear interpolation.
 * Output index j maps to input position t = 2j/3, so n input samples become
 * exactly 1.5n output samples once `flush()` drains the look-ahead sample.
 */
export class Pcm16Upsampler {
  private buf: number[] = []
  private head = 0
  private totalIn = 0
  private nextOut = 0

  push(chunk: Int16Array): Int16Array {
    if (!chunk.length) return new Int16Array(0)
    for (let i = 0; i < chunk.length; i++) this.buf.push(chunk[i])
    this.totalIn += chunk.length
    return this.produce(false)
  }

  /** Emits the final output samples using the last received sample as the right edge. */
  flush(): Int16Array {
    return this.produce(true)
  }

  reset(): void {
    this.buf = []
    this.head = 0
    this.totalIn = 0
    this.nextOut = 0
  }

  private produce(clampLast: boolean): Int16Array {
    if (this.totalIn === 0) return new Int16Array(0)
    const last = this.totalIn - 1
    const out: number[] = []
    for (;;) {
      const t = (this.nextOut * 2) / 3
      const i0 = Math.floor(t)
      const i1 = Math.ceil(t)
      if (i0 > last) break
      if (i1 > last && !clampLast) break
      const v0 = this.buf[i0 - this.head]
      const v1 = this.buf[Math.min(i1, last) - this.head]
      out.push(Math.round(v0 + (v1 - v0) * (t - i0)))
      this.nextOut++
    }
    // Drop samples that no future output will read.
    const keepFrom = Math.min(Math.floor((this.nextOut * 2) / 3), this.totalIn)
    const drop = keepFrom - this.head
    if (drop > 0) {
      this.buf.splice(0, drop)
      this.head = keepFrom
    }
    return Int16Array.from(out)
  }
}

export interface SpeechGateOptions {
  /** Speech needed before streaming starts, filters clicks. Default 150 ms. */
  minSpeechMs?: number
  /** Audio kept from before speech started. Default 300 ms. */
  preRollMs?: number
  /** Silence streamed after speech stops (server VAD ends the turn at 400 ms). Default 650 ms. */
  tailMs?: number
  minRms?: number
}

/**
 * Decides which microphone chunks go to the Realtime session. While idle it
 * only keeps a short pre-roll; once speech is detected every chunk is emitted
 * in real time, followed by enough silence for the server-side VAD
 * (`silence_duration_ms: 400`) to commit the turn.
 */
export class RealtimeSpeechGate {
  private noise = 200
  private active = false
  private speechRun = 0
  private silenceRun = 0
  private pre: Int16Array[] = []
  private preLen = 0
  private pending: Int16Array[] = []
  private readonly minSpeech: number
  private readonly preRoll: number
  private readonly tail: number
  private readonly minRms: number

  constructor(opts: SpeechGateOptions = {}) {
    const ms = (v: number) => Math.round((v * MIC_SAMPLE_RATE) / 1000)
    this.minSpeech = ms(opts.minSpeechMs ?? 150)
    this.preRoll = ms(opts.preRollMs ?? 300)
    this.tail = ms(opts.tailMs ?? 650)
    this.minRms = opts.minRms ?? 400
  }

  get isActive(): boolean {
    return this.active
  }

  push(bytes: Uint8Array, emit: (pcm16k: Int16Array) => void): void {
    const samples = pcmToInt16(bytes)
    if (!samples.length) return
    const level = rms(samples)
    const loud = level > Math.max(this.minRms, this.noise * 3)

    if (!this.active) {
      if (loud) {
        this.pending.push(samples)
        this.speechRun += samples.length
        if (this.speechRun >= this.minSpeech) {
          this.active = true
          this.silenceRun = 0
          for (const c of this.pre) emit(c)
          for (const c of this.pending) emit(c)
          this.pre = []
          this.preLen = 0
          this.pending = []
        }
        return
      }
      // Quiet: build the noise floor for the next threshold and keep pre-roll.
      this.noise = this.noise * 0.95 + level * 0.05
      this.speechRun = 0
      this.pending = []
      this.pre.push(samples)
      this.preLen += samples.length
      while (this.pre.length > 1 && this.preLen - this.pre[0].length >= this.preRoll) {
        this.preLen -= this.pre.shift()!.length
      }
      return
    }

    emit(samples)
    if (loud) {
      this.silenceRun = 0
      return
    }
    this.noise = this.noise * 0.95 + level * 0.05
    this.silenceRun += samples.length
    if (this.silenceRun >= this.tail) {
      this.active = false
      this.silenceRun = 0
      this.speechRun = 0
    }
  }

  reset(): void {
    this.active = false
    this.speechRun = 0
    this.silenceRun = 0
    this.pre = []
    this.preLen = 0
    this.pending = []
  }
}
