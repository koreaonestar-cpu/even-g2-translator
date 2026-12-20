// Cuts a continuous PCM s16le 16 kHz stream into utterances by loudness.
// Pure logic (no timers): time is measured in samples, so it is unit tested.

export const SAMPLE_RATE = 16000
/** Silence that ends an utterance. Shortened from 800 ms in v0.1.3 so replies start sooner. */
export const VAD_DEFAULT_END_SILENCE_MS = 450
/** Audio kept after the last loud sample so soft final syllables are not clipped. */
export const VAD_DEFAULT_TAIL_MS = 150

export interface VadOptions {
  /** Silence that ends an utterance. */
  endSilenceMs?: number
  /** Speech needed before an utterance starts. */
  minSpeechMs?: number
  /**
   * Speech-level audio a finished clip must contain to be sent. Shorter clips
   * (a click, a cough, a door slam) are dropped as noise.
   */
  minVoicedMs?: number
  /** Audio kept from before speech started, so first syllables are not cut. */
  preRollMs?: number
  /** Long monologues are cut here and sent in pieces. */
  maxUtteranceMs?: number
  /** Absolute floor for "speech" loudness (RMS of int16 samples). */
  minRms?: number
  /** Audio kept after the last loud sample (default 150 ms). */
  tailMs?: number
}

const ms = (v: number) => Math.round((v * SAMPLE_RATE) / 1000)

export function pcmToInt16(bytes: Uint8Array): Int16Array {
  const n = Math.floor(bytes.length / 2)
  const out = new Int16Array(n)
  const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2)
  for (let i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true)
  return out
}

function rms(samples: Int16Array): number {
  if (!samples.length) return 0
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i]
  return Math.sqrt(sum / samples.length)
}

export class Segmenter {
  private endSilence: number
  private minSpeech: number
  private minVoiced: number
  private preRoll: number
  private maxLen: number
  private minRms: number
  private tail: number

  private noise = 200
  private speaking = false
  private speechRun = 0
  private silenceRun = 0
  /** Loud samples accumulated in the current utterance. */
  private voiced = 0
  /** End of the last loud chunk in `cur` (samples), for trimming trailing silence. */
  private lastLoudEnd = 0
  private pre: Int16Array[] = []
  private preLen = 0
  private cur: Int16Array[] = []
  private curLen = 0

  /** Fires with each finished utterance. */
  constructor(
    private onUtterance: (pcm: Int16Array) => void,
    opts: VadOptions = {},
  ) {
    this.endSilence = ms(opts.endSilenceMs ?? VAD_DEFAULT_END_SILENCE_MS)
    this.minSpeech = ms(opts.minSpeechMs ?? 150)
    this.minVoiced = ms(opts.minVoicedMs ?? 250)
    this.preRoll = ms(opts.preRollMs ?? 300)
    this.maxLen = ms(opts.maxUtteranceMs ?? 15000)
    this.minRms = opts.minRms ?? 400
    this.tail = ms(opts.tailMs ?? VAD_DEFAULT_TAIL_MS)
  }

  get isSpeaking(): boolean {
    return this.speaking
  }

  push(bytes: Uint8Array): void {
    const samples = pcmToInt16(bytes)
    if (!samples.length) return
    const level = rms(samples)
    const loud = level > Math.max(this.minRms, this.noise * 3)

    if (!this.speaking) {
      if (!loud) this.noise = this.noise * 0.95 + level * 0.05
      this.keepPreRoll(samples)
      this.speechRun = loud ? this.speechRun + samples.length : 0
      if (this.speechRun >= this.minSpeech) {
        this.speaking = true
        this.silenceRun = 0
        this.cur = this.pre
        this.curLen = this.preLen
        this.lastLoudEnd = this.curLen
        this.voiced = Math.min(this.speechRun, this.curLen)
        this.pre = []
        this.preLen = 0
      }
      return
    }

    this.cur.push(samples)
    this.curLen += samples.length
    if (loud) {
      this.voiced += samples.length
      this.silenceRun = 0
      this.lastLoudEnd = this.curLen
    } else {
      // Track the background level between words too, so a changing room
      // (shop → street) does not leave the threshold stuck low or high.
      this.noise = this.noise * 0.95 + level * 0.05
      this.silenceRun += samples.length
    }
    if (this.silenceRun >= this.endSilence || this.curLen >= this.maxLen) this.finish()
  }

  /** Sends whatever is being spoken now (e.g. when pausing). */
  flush(): void {
    if (this.speaking) this.finish()
  }

  reset(): void {
    this.speaking = false
    this.speechRun = 0
    this.silenceRun = 0
    this.voiced = 0
    this.lastLoudEnd = 0
    this.pre = []
    this.preLen = 0
    this.cur = []
    this.curLen = 0
  }

  private keepPreRoll(samples: Int16Array) {
    this.pre.push(samples)
    this.preLen += samples.length
    while (this.pre.length > 1 && this.preLen - this.pre[0].length >= this.preRoll) {
      this.preLen -= this.pre.shift()!.length
    }
  }

  private finish() {
    // Drop the trailing silence that triggered the cut (keep a short tail for
    // soft final syllables). A shorter clip uploads and transcribes faster.
    const len = Math.min(this.curLen, this.lastLoudEnd + this.tail)
    const out = new Int16Array(len)
    let off = 0
    for (const c of this.cur) {
      if (off >= len) break
      const part = c.length <= len - off ? c : c.subarray(0, len - off)
      out.set(part, off)
      off += part.length
    }
    const voiced = this.voiced
    this.reset()
    // Too short to be speech (click, cough, bang): do not spend an API call on it.
    if (voiced >= this.minVoiced) this.onUtterance(out)
  }
}
