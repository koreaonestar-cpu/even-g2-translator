// Mic PCM → VAD utterance → translation engine → result handler.
// Utterances are translated one after another and delivered in speaking order.

import { translateUtterance } from './gemini'
import { translateUtteranceOpenAI } from './openai'
import { Segmenter } from './vad'
import { activeKey, type Settings } from './settings'
import { isEngineError, type TargetLang, type TranslationResult } from './types'

export type StreamStatus = 'live' | 'error'

export interface StreamHandlers {
  onResult: (r: TranslationResult, target: TargetLang) => void
  onStatus: (s: StreamStatus, message?: string) => void
  onBusy: (pending: number) => void
}

export interface StreamOptions {
  settings: Settings
  /** Override for tests. */
  translate?: (pcm: Int16Array, target: TargetLang) => Promise<TranslationResult>
}

export interface TranslationStream {
  sendPcm(chunk: Uint8Array): void
  setPaused(p: boolean): void
  close(): void
}

export function startStream(opts: StreamOptions, h: StreamHandlers): TranslationStream {
  const s = opts.settings
  const target = s.target
  let closed = false
  let fatal = false
  let paused = false
  let inFlight = 0
  // Results are applied strictly in speaking order.
  let chain: Promise<void> = Promise.resolve()

  const translate =
    opts.translate ??
    ((pcm: Int16Array) =>
      s.provider === 'gemini'
        ? translateUtterance(pcm, { apiKey: s.geminiKey, model: s.geminiModel, target })
        : translateUtteranceOpenAI(pcm, {
            apiKey: s.openaiKey,
            model: s.openaiModel,
            sttModel: s.openaiSttModel,
            target,
          }))

  const busy = () => h.onBusy(inFlight)

  const segmenter = new Segmenter((pcm) => {
    if (closed || fatal) return
    inFlight++
    busy()
    const job = translate(pcm, target).then(
      (r) => ({ ok: true as const, r }),
      (e: unknown) => ({ ok: false as const, e }),
    )
    chain = chain.then(async () => {
      const out = await job
      inFlight--
      if (closed) return
      if (out.ok) {
        // Deliver the result first (the lens body update is queued to the
        // glasses right away), then update the busy/status line.
        if (out.r.language !== 'none' && (out.r.original.trim() || out.r.translation.trim())) {
          h.onResult(out.r, target)
        }
        if (!fatal) h.onStatus('live')
        busy()
        return
      }
      busy()
      const fatalErr = isEngineError(out.e) && out.e.fatal
      if (fatalErr) fatal = true
      const message = out.e instanceof Error ? out.e.message : String(out.e)
      h.onStatus('error', message)
    })
  })

  if (!activeKey(s)) {
    fatal = true
    h.onStatus('error', 'API 키가 없습니다. 휴대폰 화면의 설정에서 입력하세요.')
  } else {
    h.onStatus('live')
  }

  return {
    sendPcm(chunk) {
      if (closed || fatal || paused) return
      segmenter.push(chunk)
    },
    setPaused(p) {
      paused = p
      if (p) segmenter.flush()
    },
    close() {
      segmenter.flush()
      closed = true
    },
  }
}
