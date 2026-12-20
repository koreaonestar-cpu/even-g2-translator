// OpenAI Realtime API (WebSocket) streaming interpreter.
//
// Flow (GA Realtime API, verified against developers.openai.com Dec 2026):
//  1. POST https://api.openai.com/v1/realtime/client_secrets with the user's
//     API key returns a short-lived client secret (ek_...) carrying the session
//     config: text-only output (output_modalities: ["text"]), 24 kHz PCM16
//     input, server VAD (400 ms silence), input transcription (gpt-transcribe)
//     and the two-way interpreter instructions.
//  2. WebSocket wss://api.openai.com/v1/realtime?model=<realtime model> is
//     authenticated in the browser with the subprotocols
//     ["realtime", "openai-insecure-api-key.<secret>"].
//  3. session.update re-applies the same config, then mic audio (16 kHz → 24 kHz
//     PCM16, base64) is streamed with input_audio_buffer.append while the user
//     is speaking.
//  4. Server VAD commits the utterance; the model answers text-only with the
//     translation JSON (response.output_text.delta / .done) while the ASR
//     transcript arrives in parallel
//     (conversation.item.input_audio_transcription.completed).
//  5. normalizeResult() + filterTranscription() validate the finished JSON and
//     the result is delivered at once (repairs go through the compact HTTP
//     chat call when the direction was wrong).
//
// Any failure before or during the session (secret fetch, socket, session
// update, disconnect) calls onFallback so the caller can switch to the
// existing 2-step HTTP path automatically.

import { JSON_KEYS, parseResultJson, toBase64 } from './gemini'
import { applyRepair, normalizeResult, type RepairDirection } from './language'
import {
  STT_EXAMPLE,
  STT_LANGUAGE,
  buildTranscriptionPrompt,
  describeOpenAIError,
  filterTranscription,
} from './openai'
import { Pcm16Upsampler, RealtimeSpeechGate } from './realtimeAudio'
import type { TargetLang, TranslationResult } from './types'

export const OPENAI_DEFAULT_REALTIME_MODEL = 'gpt-realtime-2.1-mini'
export const OPENAI_REALTIME_STT_MODEL = 'gpt-transcribe'
export const REALTIME_INPUT_RATE = 24000
export const REALTIME_TURN_SILENCE_MS = 400

const REALTIME_API = 'https://api.openai.com/v1'
export const CLIENT_SECRETS_URL = `${REALTIME_API}/realtime/client_secrets`
const SOCKET_URL = 'wss://api.openai.com/v1/realtime'
const SECRET_TIMEOUT_MS = 8000
const CONNECT_TIMEOUT_MS = 6000
/** Max mic audio kept while the socket is still connecting (bytes, ~10 s of 16 kHz PCM16). */
const MAX_BUFFERED_BYTES = 16000 * 2 * 10

const TARGET_ISO: Record<TargetLang, string> = { zh: 'zh', ja: 'ja', en: 'en' }

/**
 * Interpreter instructions for the Realtime model. Same two-way rules and
 * script checks as the compact HTTP prompt, written for live audio input and
 * text-only JSON output.
 */
export function buildRealtimeInstructions(target: TargetLang): string {
  const name = STT_LANGUAGE[target]
  const ex = STT_EXAMPLE[target]
  return (
    `You are a two-way live interpreter between Korean and ${name}. TARGET LANGUAGE: ${name}.\n` +
    `Each user turn is ONE short utterance captured from live microphone audio, in Korean, ${name}, or another language. Decide "language" from the words actually heard, never assume Korean:\n` +
    `- "ko": Korean (Hangul). "target": ${name}. "other": any third language. "none": silence/noise/unintelligible (then all other fields "").\n` +
    `- "original": exact transcription in the language spoken. Never translate it.\n` +
    `- "translation": if "language" is "ko", translate INTO ${name} (e.g. "이거 얼마예요?" → ${ex}). If "target" or "other", translate INTO natural Korean (해요체) written in Hangul only — MUST NOT be Chinese, Japanese or English (e.g. ${ex} → "이거 얼마예요?").\n` +
    `- Pronunciation fields describe the NON-Korean sentence only (the translation when "ko", otherwise the original). Fill only the field(s) for ${name}, the rest "":\n` +
    `  "pinyin": lowercase pinyin with tone marks, syllables spaced (e.g. "wǒ xiǎng kàn zhège"); "pinyin_numeric": the same pinyin with a tone number after each syllable, neutral tone 5 (e.g. "wo3 xiang3 kan4 zhe4ge5"); "reading_hangul": Hangul pronunciation guide for Japanese or English; "reading_romaji": lowercase Hepburn romaji for Japanese; "reading_ipa": IPA in slashes for English. For "other", put a Hangul pronunciation of the original in "reading_hangul".\n` +
    `Translate only the latest utterance; do not repeat earlier ones. Keep the translation short and natural. No explanations.\n` +
    `Respond with TEXT ONLY (never speak) and output ONLY a JSON object with exactly these string keys: ${JSON_KEYS}. No markdown, no extra text.`
  )
}

export interface RealtimeSessionOptions {
  model?: string
  sttModel?: string
  instructions?: string
}

/** GA Realtime session configuration (session.update / client_secrets.session). */
export function buildRealtimeSessionConfig(
  target: TargetLang,
  opts: RealtimeSessionOptions = {},
): Record<string, unknown> {
  const model = (opts.model ?? '').trim() || OPENAI_DEFAULT_REALTIME_MODEL
  const sttModel = (opts.sttModel ?? '').trim() || OPENAI_REALTIME_STT_MODEL
  return {
    type: 'realtime',
    model,
    instructions: opts.instructions ?? buildRealtimeInstructions(target),
    output_modalities: ['text'],
    audio: {
      input: {
        format: { type: 'audio/pcm', rate: REALTIME_INPUT_RATE },
        transcription: {
          model: sttModel,
          languages: ['ko', TARGET_ISO[target]],
          prompt: buildTranscriptionPrompt(target),
        },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.5,
          prefix_padding_ms: 250,
          silence_duration_ms: REALTIME_TURN_SILENCE_MS,
        },
      },
    },
  }
}

export function buildClientSecretRequest(
  target: TargetLang,
  opts: RealtimeSessionOptions = {},
): Record<string, unknown> {
  return {
    expires_after: { anchor: 'created_at', seconds: 600 },
    session: buildRealtimeSessionConfig(target, opts),
  }
}

export function buildSessionUpdateEvent(
  target: TargetLang,
  opts: RealtimeSessionOptions = {},
): Record<string, unknown> {
  return { type: 'session.update', session: buildRealtimeSessionConfig(target, opts) }
}

export function realtimeSocketUrl(model?: string): string {
  const m = (model ?? '').trim() || OPENAI_DEFAULT_REALTIME_MODEL
  return `${SOCKET_URL}?model=${encodeURIComponent(m)}`
}

/** Browser WebSocket auth: the token travels in Sec-WebSocket-Protocol, not a header. */
export function realtimeProtocols(token: string): string[] {
  return ['realtime', `openai-insecure-api-key.${token}`]
}

export class RealtimeSecretError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** True when fetch itself failed (offline / CORS) rather than an HTTP error. */
    readonly network: boolean,
  ) {
    super(message)
    this.name = 'RealtimeSecretError'
  }
}

export interface RealtimeSecretOptions extends RealtimeSessionOptions {
  apiKey: string
  target: TargetLang
  fetchFn?: typeof fetch
  timeoutMs?: number
}

async function readErrorMessage(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
  return json?.error?.message ?? res.statusText ?? ''
}

/** POST /v1/realtime/client_secrets → ephemeral client secret (ek_...). */
export async function createRealtimeClientSecret(opts: RealtimeSecretOptions): Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? SECRET_TIMEOUT_MS)
  let res: Response
  try {
    res = await fetchFn(CLIENT_SECRETS_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildClientSecretRequest(opts.target, opts)),
      signal: ctrl.signal,
    })
  } catch {
    throw new RealtimeSecretError('인터넷 연결을 확인하세요.', 0, true)
  } finally {
    clearTimeout(timer)
  }
  if (!res.ok) throw new RealtimeSecretError(await readErrorMessage(res), res.status, false)
  const json = (await res.json().catch(() => ({}))) as {
    value?: unknown
    client_secret?: { value?: unknown }
  }
  const value =
    typeof json.value === 'string' && json.value
      ? json.value
      : typeof json.client_secret?.value === 'string'
        ? json.client_secret.value
        : ''
  if (!value) throw new RealtimeSecretError('실시간 세션 토큰을 받지 못했습니다.', 0, false)
  return value
}

export interface RealtimeProcessorCallbacks {
  onResult: (r: TranslationResult) => void
  onBusy?: (busy: boolean) => void
  onError?: (message: string) => void
  repair?: (original: string, direction: RepairDirection) => Promise<TranslationResult>
}

interface Turn {
  itemId: string | null
  responseId?: string
  transcript?: string
}

function outputTextFromResponse(response: Record<string, unknown>): string {
  const output = response.output
  if (!Array.isArray(output)) return ''
  let text = ''
  for (const item of output) {
    if (!item || typeof item !== 'object') continue
    const content = (item as { content?: unknown }).content
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const p = part as { type?: unknown; text?: unknown }
      if ((p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string') text += p.text
    }
  }
  return text
}

/**
 * Pure server-event state machine for one Realtime session. Feed it parsed
 * server events; it pairs each finished response JSON with the input
 * transcription of that turn, validates it (filterTranscription /
 * normalizeResult), repairs wrong-direction answers and delivers results in
 * speaking order.
 */
export class RealtimeEventProcessor {
  private turns: Turn[] = []
  private deltas = new Map<string, string>()
  private doneResponses = new Set<string>()
  private chain: Promise<void> = Promise.resolve()

  constructor(
    private readonly target: TargetLang,
    private readonly cb: RealtimeProcessorCallbacks,
  ) {}

  handleEvent(ev: Record<string, unknown>): void {
    const type = typeof ev.type === 'string' ? ev.type : ''
    switch (type) {
      case 'input_audio_buffer.committed': {
        const itemId = typeof ev.item_id === 'string' ? ev.item_id : ''
        if (itemId && !this.turns.some((t) => t.itemId === itemId)) this.turns.push({ itemId })
        return
      }
      case 'conversation.item.input_audio_transcription.completed': {
        const itemId = typeof ev.item_id === 'string' ? ev.item_id : ''
        const turn = this.turnForItem(itemId)
        turn.transcript = typeof ev.transcript === 'string' ? ev.transcript : ''
        return
      }
      case 'input_audio_buffer.speech_stopped':
      case 'response.created':
        this.cb.onBusy?.(true)
        return
      case 'response.output_text.delta':
      case 'response.text.delta': {
        const id = typeof ev.response_id === 'string' ? ev.response_id : ''
        const delta = typeof ev.delta === 'string' ? ev.delta : ''
        this.deltas.set(id, (this.deltas.get(id) ?? '') + delta)
        return
      }
      case 'response.output_text.done':
      case 'response.text.done': {
        const id = typeof ev.response_id === 'string' ? ev.response_id : ''
        const text = typeof ev.text === 'string' ? ev.text : (this.deltas.get(id) ?? '')
        this.finishResponse(id, text)
        return
      }
      case 'response.done': {
        const response = (ev.response ?? {}) as Record<string, unknown>
        const id = typeof response.id === 'string' ? response.id : ''
        if (this.doneResponses.has(id)) return
        const text = outputTextFromResponse(response)
        if (text) this.finishResponse(id, text)
        else {
          this.doneResponses.add(id)
          this.cb.onBusy?.(false)
        }
        return
      }
      case 'error': {
        const err = (ev.error ?? {}) as { message?: unknown; code?: unknown; type?: unknown }
        const code = typeof err.code === 'string' ? err.code : ''
        const etype = typeof err.type === 'string' ? err.type : ''
        const msg = typeof err.message === 'string' ? err.message : ''
        if (msg && (etype === 'server_error' || code === 'rate_limit_exceeded' || code === 'invalid_api_key')) {
          this.cb.onError?.(msg)
          this.cb.onBusy?.(false)
        }
        return
      }
      default:
        return
    }
  }

  /** Resolves once every queued result (and repair call) has been delivered. */
  whenIdle(): Promise<void> {
    return this.chain
  }

  private turnForItem(itemId: string): Turn {
    const found = this.turns.find((t) => t.itemId === itemId)
    if (found) return found
    const turn: Turn = { itemId: itemId || null }
    this.turns.push(turn)
    return turn
  }

  private claimTurn(responseId: string): Turn {
    // A response belongs to the most recently committed input turn. Scanning
    // backwards keeps a stale (cancelled/empty) turn from stealing a later
    // response and pairing it with the wrong transcript.
    for (let i = this.turns.length - 1; i >= 0; i--) {
      const t = this.turns[i]
      if (!t.responseId) {
        t.responseId = responseId
        return t
      }
    }
    const turn: Turn = { itemId: null, responseId }
    this.turns.push(turn)
    return turn
  }

  private finishResponse(responseId: string, text: string): void {
    if (this.doneResponses.has(responseId)) return
    this.doneResponses.add(responseId)
    const raw = text.trim() || (this.deltas.get(responseId) ?? '').trim()
    this.deltas.delete(responseId)
    if (!raw) {
      this.cb.onBusy?.(false)
      return
    }
    const turn = this.claimTurn(responseId)
    this.chain = this.chain.then(async () => {
      let result: TranslationResult | null = null
      try {
        result = await this.buildResult(turn, raw)
      } catch {
        result = null
      }
      if (result) this.cb.onResult(result)
      this.cb.onBusy?.(false)
    })
  }

  private async buildResult(turn: Turn, raw: string): Promise<TranslationResult | null> {
    const parsed = parseResultJson(raw)
    if (parsed.language === 'none' || (!parsed.original.trim() && !parsed.translation.trim())) return null

    // The parallel ASR transcript is the exact words heard when it is available;
    // its script filter also drops noise hallucinations the model may repeat.
    let original = parsed.original
    if (turn.transcript !== undefined) {
      const asr = filterTranscription(turn.transcript, this.target)
      if (asr) original = asr
      else if (!filterTranscription(parsed.original, this.target)) return null
    }
    original = filterTranscription(original, this.target)
    if (!original) return null

    const normalized = normalizeResult({ ...parsed, original }, this.target)
    if (!normalized.repair) return normalized.result
    if (!this.cb.repair) return normalized.result
    try {
      const repaired = await this.cb.repair(original, normalized.repair)
      return applyRepair(normalized.result, repaired, normalized.repair, this.target)
    } catch {
      return normalized.result
    }
  }
}

export interface RealtimeSocket {
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onerror: ((ev: unknown) => void) | null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null
}

export type RealtimeSocketCtor = new (url: string, protocols?: string | string[]) => RealtimeSocket

export interface RealtimeOptions extends RealtimeSessionOptions {
  apiKey: string
  target: TargetLang
  fetchFn?: typeof fetch
  WebSocketImpl?: RealtimeSocketCtor
  /** Overrides for tests. */
  secretTimeoutMs?: number
  connectTimeoutMs?: number
  repair?: (original: string, direction: RepairDirection) => Promise<TranslationResult>
}

export interface RealtimeCallbacks {
  onReady?: () => void
  onResult: (r: TranslationResult) => void
  onBusy?: (busy: boolean) => void
  onError?: (message: string) => void
  /**
   * Realtime is unavailable. `buffered` holds the raw 16 kHz mic chunks
   * received while connecting so the HTTP fallback can still translate them;
   * `fatal` is true when retrying through HTTP is pointless (bad key / quota).
   */
  onFallback: (reason: string, buffered: Uint8Array[], fatal?: boolean) => void
}

export interface RealtimeSession {
  readonly state: 'connecting' | 'live' | 'fallback' | 'closed'
  sendPcm(chunk: Uint8Array): void
  setPaused(paused: boolean): void
  close(): void
}

function errorMessageOf(ev: Record<string, unknown>): string {
  const err = (ev.error ?? {}) as { message?: unknown }
  return typeof err.message === 'string' && err.message ? err.message : '알 수 없는 오류'
}

/** Opens a Realtime WebSocket session and streams mic audio until it fails or closes. */
export function connectOpenAIRealtime(opts: RealtimeOptions, cb: RealtimeCallbacks): RealtimeSession {
  let state: RealtimeSession['state'] = 'connecting'
  let socket: RealtimeSocket | null = null
  let paused = false
  let openTimer: ReturnType<typeof setTimeout> | null = null
  let readyTimer: ReturnType<typeof setTimeout> | null = null
  const buffered: Uint8Array[] = []
  const gate = new RealtimeSpeechGate()
  const upsampler = new Pcm16Upsampler()
  const processor = new RealtimeEventProcessor(opts.target, {
    onResult: cb.onResult,
    onBusy: cb.onBusy,
    onError: cb.onError,
    repair: opts.repair,
  })

  const clearTimers = () => {
    if (openTimer) {
      clearTimeout(openTimer)
      openTimer = null
    }
    if (readyTimer) {
      clearTimeout(readyTimer)
      readyTimer = null
    }
  }

  const fail = (reason: string, fatal = false) => {
    if (state !== 'connecting' && state !== 'live') return
    state = 'fallback'
    clearTimers()
    const s = socket
    socket = null
    if (s) {
      try {
        s.close(1000, 'fallback')
      } catch {
        /* ignore */
      }
    }
    const rest = buffered.splice(0)
    cb.onFallback(reason, rest, fatal)
  }

  const sendEvent = (event: Record<string, unknown>) => {
    if (!socket || state !== 'live') return
    try {
      socket.send(JSON.stringify(event))
    } catch {
      /* the socket close handler falls back to HTTP */
    }
  }

  const appendAudio = (pcm16k: Int16Array) => {
    const pcm24 = upsampler.push(pcm16k)
    if (!pcm24.length) return
    const bytes = new Uint8Array(pcm24.buffer, pcm24.byteOffset, pcm24.byteLength)
    sendEvent({ type: 'input_audio_buffer.append', audio: toBase64(bytes) })
  }

  const processAudio = (chunk: Uint8Array) => {
    if (paused || state !== 'live') return
    gate.push(chunk, appendAudio)
  }

  const becomeReady = () => {
    if (state !== 'connecting') return
    state = 'live'
    clearTimers()
    cb.onReady?.()
    const queued = buffered.splice(0)
    for (const c of queued) processAudio(c)
  }

  const handleMessage = (data: unknown) => {
    if (typeof data !== 'string') return
    let ev: Record<string, unknown>
    try {
      ev = JSON.parse(data) as Record<string, unknown>
    } catch {
      return
    }
    const type = typeof ev.type === 'string' ? ev.type : ''
    if (state === 'connecting') {
      if (type === 'session.updated') {
        becomeReady()
        return
      }
      if (type === 'error') {
        fail(`실시간 세션 설정 오류: ${errorMessageOf(ev)}`)
        return
      }
      if (type !== 'session.created') return
    }
    processor.handleEvent(ev)
  }

  const openSocket = (token: string) => {
    if (state !== 'connecting') return
    const Impl = opts.WebSocketImpl ?? (globalThis.WebSocket as unknown as RealtimeSocketCtor | undefined)
    if (!Impl) {
      fail('이 환경에서는 실시간 WebSocket을 쓸 수 없습니다.')
      return
    }
    let ws: RealtimeSocket
    try {
      ws = new Impl(realtimeSocketUrl(opts.model), realtimeProtocols(token))
    } catch {
      fail('실시간 연결을 열지 못해 기존 방식으로 전환합니다.')
      return
    }
    socket = ws
    const timeoutMs = opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    openTimer = setTimeout(() => {
      if (state === 'connecting') fail('실시간 연결 시간이 초과되어 기존 방식으로 전환합니다.')
    }, timeoutMs)
    ws.onopen = () => {
      if (state !== 'connecting') return
      if (openTimer) {
        clearTimeout(openTimer)
        openTimer = null
      }
      try {
        ws.send(JSON.stringify(buildSessionUpdateEvent(opts.target, opts)))
      } catch {
        fail('실시간 연결을 열지 못해 기존 방식으로 전환합니다.')
        return
      }
      readyTimer = setTimeout(() => {
        if (state === 'connecting') fail('실시간 세션 준비 시간이 초과되어 기존 방식으로 전환합니다.')
      }, timeoutMs)
    }
    ws.onmessage = (ev) => handleMessage(ev.data)
    ws.onerror = () => {
      if (state === 'connecting' || state === 'live') fail('실시간 연결 오류로 기존 방식으로 전환합니다.')
    }
    ws.onclose = () => {
      if (state === 'connecting' || state === 'live') fail('실시간 연결이 끊겨 기존 방식으로 전환합니다.')
    }
  }

  void (async () => {
    let token: string
    try {
      token = await createRealtimeClientSecret({
        apiKey: opts.apiKey,
        target: opts.target,
        model: opts.model,
        sttModel: opts.sttModel,
        instructions: opts.instructions,
        fetchFn: opts.fetchFn,
        timeoutMs: opts.secretTimeoutMs,
      })
    } catch (err) {
      if (state !== 'connecting') return
      if (err instanceof RealtimeSecretError) {
        if (err.network) {
          // fetch was blocked (CORS/offline) — try the socket with the API key in the subprotocol.
          token = opts.apiKey
        } else if (err.status === 401 || err.status === 403 || err.status === 429) {
          fail(describeOpenAIError(err.status, err.message).message, true)
          return
        } else {
          fail(`실시간 세션을 만들지 못해 기존 방식으로 전환합니다. (${err.message})`)
          return
        }
      } else {
        fail('실시간 세션을 만들지 못해 기존 방식으로 전환합니다.')
        return
      }
    }
    openSocket(token)
  })()

  return {
    get state() {
      return state
    },
    sendPcm(chunk: Uint8Array) {
      if (state === 'closed' || state === 'fallback' || !chunk.length) return
      if (state === 'connecting') {
        buffered.push(chunk)
        let total = 0
        for (const c of buffered) total += c.length
        while (buffered.length > 1 && total > MAX_BUFFERED_BYTES) total -= buffered.shift()!.length
        return
      }
      processAudio(chunk)
    },
    setPaused(p: boolean) {
      paused = p
      if (p) {
        gate.reset()
        upsampler.reset()
        sendEvent({ type: 'input_audio_buffer.clear' })
      }
    },
    close() {
      if (state === 'closed') return
      state = 'closed'
      clearTimers()
      gate.reset()
      upsampler.reset()
      const s = socket
      socket = null
      buffered.length = 0
      if (s) {
        try {
          s.close(1000, 'done')
        } catch {
          /* ignore */
        }
      }
    },
  }
}
