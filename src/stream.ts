// Mic PCM → translation engine → result handler.
// With OpenAI selected, the Realtime WebSocket path streams the audio live and
// delivers the result as soon as the text is done. If that connection cannot
// be opened or drops, the stream switches to the existing HTTP path (local VAD
// → upload → translate) automatically, replaying any audio buffered while the
// socket was connecting.

import { translateUtterance } from './gemini'
import { repairTranslationOpenAI, translateUtteranceOpenAI } from './openai'
import {
  connectOpenAIRealtime,
  type RealtimeCallbacks,
  type RealtimeOptions,
  type RealtimeSession,
} from './openaiRealtime'
import { Segmenter } from './vad'
import { activeKey, type Settings } from './settings'
import { isEngineError, type TargetLang, type TranslationResult } from './types'

export type StreamStatus = 'live' | 'fallback' | 'error'

export interface StreamHandlers {
  onResult: (r: TranslationResult, target: TargetLang) => void
  onStatus: (s: StreamStatus, message?: string) => void
  onBusy: (pending: number) => void
}

export interface StreamOptions {
  settings: Settings
  /** Override for tests. */
  translate?: (pcm: Int16Array, target: TargetLang) => Promise<TranslationResult>
  /** Override for tests: replaces connectOpenAIRealtime. */
  connectRealtime?: (opts: RealtimeOptions, cb: RealtimeCallbacks) => RealtimeSession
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

  // ── HTTP path: local VAD cuts utterances, then upload each clip ─────────────
  const onUtterance = (pcm: Int16Array) => {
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
  }

  let segmenter: Segmenter | null = null
  const httpBuffered: Uint8Array[] = []
  const ensureSegmenter = (): Segmenter => {
    if (!segmenter) {
      segmenter = new Segmenter(onUtterance)
      for (const c of httpBuffered.splice(0)) segmenter.push(c)
    }
    return segmenter
  }
  const feedHttp = (chunk: Uint8Array) => {
    if (segmenter) segmenter.push(chunk)
    else httpBuffered.push(chunk)
  }

  // ── Realtime path (OpenAI WebSocket streaming, default when OpenAI chosen) ──
  let realtimeActive = false
  let realtime: RealtimeSession | null = null
  const useRealtime = s.provider === 'openai' && s.openaiRealtime !== false

  if (!activeKey(s)) {
    fatal = true
    h.onStatus('error', 'API 키가 없습니다. 휴대폰 화면의 설정에서 입력하세요.')
  } else {
    h.onStatus('live')
    if (useRealtime) {
      realtimeActive = true
      const connect = opts.connectRealtime ?? connectOpenAIRealtime
      try {
        realtime = connect(
          {
            apiKey: s.openaiKey,
            model: s.openaiRealtimeModel,
            target,
            repair: (original, direction) =>
              repairTranslationOpenAI(original, direction, {
                apiKey: s.openaiKey,
                model: s.openaiModel,
                target,
              }),
          },
          {
            onReady: () => {
              if (!closed && !fatal) h.onStatus('live')
            },
            onResult: (r) => {
              if (closed || fatal || !realtimeActive) return
              if (r.language !== 'none' && (r.original.trim() || r.translation.trim())) {
                h.onResult(r, target)
              }
              h.onStatus('live')
            },
            onBusy: (b) => {
              if (closed || fatal || !realtimeActive) return
              inFlight = b ? 1 : 0
              busy()
            },
            onError: (message) => {
              if (closed || fatal || !realtimeActive) return
              h.onStatus('error', message)
            },
            onFallback: (reason, buffered, wasFatal) => {
              if (closed) return
              realtimeActive = false
              realtime = null
              inFlight = 0
              if (wasFatal) {
                fatal = true
                h.onStatus('error', reason)
                return
              }
              h.onStatus('fallback', reason)
              busy()
              const seg = ensureSegmenter()
              for (const c of buffered) seg.push(c)
            },
          },
        )
      } catch {
        realtimeActive = false
        h.onStatus('fallback', '실시간 연결을 시작하지 못해 기존 방식으로 전환합니다.')
        ensureSegmenter()
      }
    } else {
      ensureSegmenter()
    }
  }

  return {
    sendPcm(chunk) {
      if (closed || fatal || paused) return
      if (realtimeActive && realtime) {
        realtime.sendPcm(chunk)
        return
      }
      feedHttp(chunk)
    },
    setPaused(p) {
      paused = p
      if (p) {
        if (realtimeActive && realtime) realtime.setPaused(true)
        else segmenter?.flush()
      } else if (realtimeActive && realtime) {
        realtime.setPaused(false)
      }
    },
    close() {
      if (!realtimeActive) segmenter?.flush()
      closed = true
      if (realtime) {
        realtime.close()
        realtime = null
      }
    },
  }
}
