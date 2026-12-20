import { describe, expect, it } from 'vitest'
import {
  CLIENT_SECRETS_URL,
  RealtimeEventProcessor,
  buildClientSecretRequest,
  buildRealtimeInstructions,
  buildRealtimeSessionConfig,
  buildSessionUpdateEvent,
  connectOpenAIRealtime,
  createRealtimeClientSecret,
  realtimeProtocols,
  realtimeSocketUrl,
  type RealtimeCallbacks,
  type RealtimeOptions,
  type RealtimeSocket,
  type RealtimeSocketCtor,
} from '../src/openaiRealtime'
import type { TranslationResult } from '../src/types'

const KO_TO_ZH = {
  language: 'ko',
  original: '이거 얼마예요?',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyin_numeric: 'zhe4ge5 duo1shao3 qian2',
  reading_hangul: '',
  reading_romaji: '',
  reading_ipa: '',
}

const ZH_MISLABELLED = {
  language: 'ko',
  original: '这个多少钱？',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyin_numeric: 'zhe4ge5 duo1shao3 qian2',
  reading_hangul: '',
  reading_romaji: '',
  reading_ipa: '',
}

const ZH_TO_KO = {
  language: 'target',
  original: '这个多少钱？',
  translation: '이거 얼마예요?',
  pinyin: 'zhège duōshǎo qián',
  pinyin_numeric: 'zhe4ge5 duo1shao3 qian2',
  reading_hangul: '',
  reading_romaji: '',
  reading_ipa: '',
}

function jsonResponse(json: unknown, status = 200): Response {
  return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })
}

function pcm(samples: number, amp: number): Uint8Array {
  const a = new Int16Array(samples).fill(amp)
  return new Uint8Array(a.buffer)
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms))

class FakeSocket implements RealtimeSocket {
  static instances: FakeSocket[] = []
  sent: string[] = []
  closed = false
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null

  constructor(
    public url: string,
    public protocols?: string | string[],
  ) {
    FakeSocket.instances.push(this)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(code?: number, reason?: string): void {
    this.closed = true
    this.onclose?.({ code, reason })
  }

  open(): void {
    this.onopen?.({})
  }

  message(ev: unknown): void {
    this.onmessage?.({ data: typeof ev === 'string' ? ev : JSON.stringify(ev) })
  }

  error(): void {
    this.onerror?.({})
  }

  serverClose(): void {
    this.onclose?.({})
  }

  events(): Record<string, unknown>[] {
    return this.sent.map((s) => JSON.parse(s) as Record<string, unknown>)
  }

  appends(): string[] {
    return this.events()
      .filter((e) => e.type === 'input_audio_buffer.append')
      .map((e) => String(e.audio ?? ''))
  }
}

interface Harness {
  session: ReturnType<typeof connectOpenAIRealtime>
  results: TranslationResult[]
  fallbacks: { reason: string; buffered: Uint8Array[]; fatal?: boolean }[]
  errors: string[]
  busies: boolean[]
}

function start(over: Partial<RealtimeOptions> = {}, cbOver: Partial<RealtimeCallbacks> = {}): Harness {
  FakeSocket.instances = []
  const results: TranslationResult[] = []
  const fallbacks: { reason: string; buffered: Uint8Array[]; fatal?: boolean }[] = []
  const errors: string[] = []
  const busies: boolean[] = []
  const fetchFn =
    over.fetchFn ?? ((async () => jsonResponse({ value: 'ek_123', expires_at: 1 })) as typeof fetch)
  const session = connectOpenAIRealtime(
    {
      apiKey: 'sk-test',
      target: 'zh',
      model: 'gpt-realtime-2.1-mini',
      fetchFn,
      WebSocketImpl: FakeSocket as unknown as RealtimeSocketCtor,
      ...over,
    },
    {
      onResult: (r) => results.push(r),
      onFallback: (reason, buffered, fatal) => fallbacks.push({ reason, buffered, fatal }),
      onError: (m) => errors.push(m),
      onBusy: (b) => busies.push(b),
      ...cbOver,
    },
  )
  return { session, results, fallbacks, errors, busies }
}

/** Starts a session and drives it to `live` (session.created → session.updated). */
async function startLive(over: Partial<RealtimeOptions> = {}, cbOver: Partial<RealtimeCallbacks> = {}) {
  const h = start(over, cbOver)
  await tick()
  const ws = FakeSocket.instances[0]
  ws.open()
  ws.message({ type: 'session.created', session: {} })
  ws.message({ type: 'session.updated', session: {} })
  expect(h.session.state).toBe('live')
  return { ...h, ws }
}

describe('Realtime session configuration', () => {
  it('builds the GA session config: text-only output, 24 kHz PCM, server VAD, gpt-transcribe', () => {
    const cfg = buildRealtimeSessionConfig('zh', { model: 'gpt-realtime-2.1-mini' })
    expect(cfg.type).toBe('realtime')
    expect(cfg.model).toBe('gpt-realtime-2.1-mini')
    expect(cfg.output_modalities).toEqual(['text'])
    const audio = cfg.audio as {
      input: {
        format: { type: string; rate: number }
        transcription: { model: string; languages: string[]; prompt: string }
        turn_detection: Record<string, unknown>
      }
    }
    expect(audio.input.format).toEqual({ type: 'audio/pcm', rate: 24000 })
    expect(audio.input.turn_detection).toEqual({
      type: 'server_vad',
      threshold: 0.5,
      prefix_padding_ms: 250,
      silence_duration_ms: 400,
    })
    expect(audio.input.transcription.model).toBe('gpt-transcribe')
    expect(audio.input.transcription.languages).toEqual(['ko', 'zh'])
    expect(audio.input.transcription.prompt).toContain('Simplified Chinese')
    // Legacy flat fields must not be sent to the GA endpoint.
    expect(cfg).not.toHaveProperty('modalities')
    expect(cfg).not.toHaveProperty('input_audio_format')
    expect(cfg).not.toHaveProperty('input_audio_transcription')
  })

  it('keeps the two-way interpreter rules and script checks in the realtime instructions', () => {
    const zh = buildRealtimeInstructions('zh')
    expect(zh).toContain('two-way live interpreter')
    expect(zh).toContain('translate INTO natural Korean')
    expect(zh).toContain('translate INTO Simplified Chinese')
    expect(zh).toContain('MUST NOT be Chinese, Japanese or English')
    expect(zh).toContain('"pinyin_numeric"')
    expect(zh).toContain('Respond with TEXT ONLY')
    expect(zh).toContain('silence/noise/unintelligible')
    const ja = buildRealtimeInstructions('ja')
    expect(ja).toContain('Japanese')
    expect(ja).toContain('"reading_romaji"')
    expect(ja).not.toContain('Simplified Chinese')
    const en = buildRealtimeInstructions('en')
    expect(en).toContain('TARGET LANGUAGE: English')
    expect(en).toContain('"reading_ipa"')
    expect(en).not.toContain('TARGET LANGUAGE: Japanese')
    expect(en).not.toContain('translate INTO Simplified Chinese')
    const jaAudio = buildRealtimeSessionConfig('ja').audio as {
      input: { transcription: { languages: string[]; prompt: string } }
    }
    expect(jaAudio.input.transcription.languages).toEqual(['ko', 'ja'])
    expect(jaAudio.input.transcription.prompt).toContain('Japanese')
  })

  it('builds client secret and session.update requests and socket addressing', () => {
    const secret = buildClientSecretRequest('zh', { model: 'gpt-realtime-2.1-mini' })
    expect(secret.expires_after).toEqual({ anchor: 'created_at', seconds: 600 })
    expect((secret.session as Record<string, unknown>).type).toBe('realtime')
    const update = buildSessionUpdateEvent('zh', { model: 'gpt-realtime-2.1-mini' })
    expect(update.type).toBe('session.update')
    expect((update.session as Record<string, unknown>).output_modalities).toEqual(['text'])
    expect(realtimeSocketUrl('gpt-realtime-2.1-mini')).toBe(
      'wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',
    )
    expect(realtimeProtocols('ek_abc')).toEqual(['realtime', 'openai-insecure-api-key.ek_abc'])
  })

  it('POSTs the API key to /v1/realtime/client_secrets and returns the ephemeral secret', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchFn = (async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! })
      return jsonResponse({ value: 'ek_test', expires_at: 1 })
    }) as typeof fetch
    const secret = await createRealtimeClientSecret({
      apiKey: 'sk-test',
      target: 'zh',
      model: 'gpt-realtime-2.1-mini',
      fetchFn,
    })
    expect(secret).toBe('ek_test')
    expect(calls[0].url).toBe(CLIENT_SECRETS_URL)
    expect(calls[0].url).toBe('https://api.openai.com/v1/realtime/client_secrets')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    const body = JSON.parse(String(calls[0].init.body)) as {
      expires_after: unknown
      session: { type: string; output_modalities: string[] }
    }
    expect(body.expires_after).toEqual({ anchor: 'created_at', seconds: 600 })
    expect(body.session.type).toBe('realtime')
    expect(body.session.output_modalities).toEqual(['text'])
  })
})

describe('Realtime WebSocket streaming', () => {
  it('connects with the ephemeral token, streams 24 kHz audio and delivers the finished JSON at once', async () => {
    const h = start()
    await tick()
    expect(FakeSocket.instances).toHaveLength(1)
    const ws = FakeSocket.instances[0]
    expect(ws.url).toBe('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini')
    expect(ws.protocols).toEqual(['realtime', 'openai-insecure-api-key.ek_123'])

    ws.open()
    expect(ws.closed).toBe(false)
    const update = ws.events()[0]
    expect(update.type).toBe('session.update')
    expect((update.session as Record<string, unknown>).output_modalities).toEqual(['text'])

    ws.message({ type: 'session.created', session: {} })
    expect(h.session.state).toBe('connecting')
    ws.message({ type: 'session.updated', session: {} })
    expect(h.session.state).toBe('live')

    // 500 ms of speech (5 × 100 ms chunks at 16 kHz) → appended as 24 kHz PCM
    for (let i = 0; i < 5; i++) h.session.sendPcm(pcm(1600, 3000))
    const appends = ws.appends()
    expect(appends.length).toBeGreaterThan(0)
    const totalSamples = appends.reduce((n, a) => n + base64ToBytes(a).length / 2, 0)
    expect(totalSamples).toBeGreaterThanOrEqual(11990)
    expect(totalSamples).toBeLessThanOrEqual(12000)

    // Server turn: VAD stop → commit → ASR transcript + streamed JSON response
    ws.message({ type: 'input_audio_buffer.speech_stopped' })
    ws.message({ type: 'input_audio_buffer.committed', item_id: 'item_1' })
    ws.message({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'item_1',
      transcript: '이거 얼마예요?',
    })
    ws.message({ type: 'response.created', response: { id: 'resp_1' } })
    const full = JSON.stringify(KO_TO_ZH)
    ws.message({ type: 'response.output_text.delta', response_id: 'resp_1', delta: full.slice(0, 24) })
    ws.message({ type: 'response.output_text.delta', response_id: 'resp_1', delta: full.slice(24) })
    ws.message({ type: 'response.output_text.done', response_id: 'resp_1', text: full })
    await tick()

    expect(h.results).toHaveLength(1)
    expect(h.results[0].language).toBe('ko')
    expect(h.results[0].original).toBe('이거 얼마예요?')
    expect(h.results[0].translation).toBe('这个多少钱？')
    expect(h.results[0].pinyin).toBe('zhège duōshǎo qián')
    expect(h.results[0].pinyinNumeric).toBe('zhe4ge5 duo1shao3 qian2')
    expect(h.fallbacks).toHaveLength(0)
    // busy turns on at speech stop and off once the result is delivered
    expect(h.busies[0]).toBe(true)
    expect(h.busies[h.busies.length - 1]).toBe(false)

    h.session.close()
    expect(ws.closed).toBe(true)
    expect(h.session.state).toBe('closed')
  })

  it('uses the ASR transcript as the exact original and falls back to the collected deltas', async () => {
    const { ws, session, results } = await startLive()
    ws.message({ type: 'input_audio_buffer.committed', item_id: 'item_1' })
    ws.message({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'item_1',
      transcript: '这个多少钱？',
    })
    const full = JSON.stringify({ ...ZH_TO_KO, original: '这个多少钱' })
    ws.message({ type: 'response.output_text.delta', response_id: 'resp_1', delta: full })
    // no text field on done: the accumulated delta is used
    ws.message({ type: 'response.output_text.done', response_id: 'resp_1' })
    await tick()
    expect(results).toHaveLength(1)
    expect(results[0].language).toBe('target')
    expect(results[0].original).toBe('这个多少钱？')
    expect(results[0].translation).toBe('이거 얼마예요?')
    // legacy beta event names still work
    ws.message({ type: 'response.text.done', response_id: 'resp_2', text: JSON.stringify(KO_TO_ZH) })
    await tick()
    expect(results).toHaveLength(2)
    session.close()
  })

  it('repairs a wrong-direction answer through the chat repair callback', async () => {
    const repairs: { original: string; direction: string }[] = []
    const { ws, session, results } = await startLive({
      repair: async (original, direction) => {
        repairs.push({ original, direction })
        return {
          language: 'target',
          original,
          translation: '이거 얼마예요?',
          pinyin: 'zhège duōshǎo qián',
          pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
          readingHangul: '',
          readingRomaji: '',
          readingIpa: '',
        }
      },
    })
    ws.message({ type: 'input_audio_buffer.committed', item_id: 'item_1' })
    ws.message({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'item_1',
      transcript: '这个多少钱？',
    })
    ws.message({ type: 'response.output_text.done', response_id: 'resp_1', text: JSON.stringify(ZH_MISLABELLED) })
    await tick()
    expect(repairs).toHaveLength(1)
    expect(repairs[0]).toEqual({ original: '这个多少钱？', direction: 'toKorean' })
    expect(results).toHaveLength(1)
    expect(results[0].language).toBe('target')
    expect(results[0].original).toBe('这个多少钱？')
    expect(results[0].translation).toBe('이거 얼마예요?')
    expect(results[0].pinyin).toBe('zhège duōshǎo qián')
    session.close()
  })

  it('drops noise/hallucination turns filtered by the transcription check or language "none"', async () => {
    const { ws, session, results } = await startLive()
    // ASR hallucination + model echoing it
    ws.message({ type: 'input_audio_buffer.committed', item_id: 'item_1' })
    ws.message({
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'item_1',
      transcript: 'túrka.',
    })
    ws.message({
      type: 'response.output_text.done',
      response_id: 'resp_1',
      text: JSON.stringify({ ...KO_TO_ZH, language: 'ko', original: 'túrka.', translation: 'túrka.', pinyin: '', pinyin_numeric: '' }),
    })
    await tick()
    expect(results).toHaveLength(0)
    // model itself says "none"
    ws.message({
      type: 'response.output_text.done',
      response_id: 'resp_2',
      text: JSON.stringify({ language: 'none', original: '', translation: '' }),
    })
    await tick()
    expect(results).toHaveLength(0)
    session.close()
  })

  it('reads the text from response.done when no output_text.done event arrived', async () => {
    const results: TranslationResult[] = []
    const p = new RealtimeEventProcessor('zh', { onResult: (r) => results.push(r) })
    p.handleEvent({
      type: 'response.done',
      response: {
        id: 'resp_9',
        status: 'completed',
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [{ type: 'output_text', text: JSON.stringify(KO_TO_ZH) }],
          },
        ],
      },
    })
    await p.whenIdle()
    expect(results).toHaveLength(1)
    expect(results[0].translation).toBe('这个多少钱？')
  })

  it('clears the input buffer and stops appending while paused', async () => {
    const { ws, session } = await startLive()
    session.setPaused(true)
    expect(ws.events().some((e) => e.type === 'input_audio_buffer.clear')).toBe(true)
    const before = ws.appends().length
    for (let i = 0; i < 3; i++) session.sendPcm(pcm(1600, 3000))
    expect(ws.appends()).toHaveLength(before)
    session.setPaused(false)
    for (let i = 0; i < 2; i++) session.sendPcm(pcm(1600, 3000))
    expect(ws.appends().length).toBeGreaterThan(before)
    session.close()
  })
})

describe('Realtime automatic fallback', () => {
  it('falls back with audio buffered while connecting when the realtime session cannot be created', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: { message: 'gpt-4o-mini is not a realtime model' } }, 400)) as typeof fetch
    const h = start({ fetchFn, model: 'gpt-4o-mini' })
    h.session.sendPcm(pcm(160, 1000))
    h.session.sendPcm(pcm(160, 1000))
    await tick()
    expect(h.session.state).toBe('fallback')
    expect(FakeSocket.instances).toHaveLength(0)
    expect(h.fallbacks).toHaveLength(1)
    expect(h.fallbacks[0].fatal).toBe(false)
    expect(h.fallbacks[0].buffered).toHaveLength(2)
    expect(h.fallbacks[0].reason).toContain('실시간 세션을 만들지 못해')
  })

  it('reports a bad API key (401) as fatal instead of retrying through HTTP', async () => {
    const fetchFn = (async () =>
      jsonResponse({ error: { message: 'Incorrect API key provided' } }, 401)) as typeof fetch
    const h = start({ fetchFn })
    await tick()
    expect(h.session.state).toBe('fallback')
    expect(h.fallbacks).toHaveLength(1)
    expect(h.fallbacks[0].fatal).toBe(true)
    expect(h.fallbacks[0].reason).toContain('OpenAI API 키가 올바르지 않습니다')
  })

  it('tries the API key directly in the WebSocket subprotocol when the secret fetch is blocked', async () => {
    const fetchFn = (async () => {
      throw new TypeError('Failed to fetch')
    }) as typeof fetch
    const h = start({ fetchFn })
    await tick()
    expect(FakeSocket.instances).toHaveLength(1)
    expect(FakeSocket.instances[0].protocols).toEqual(['realtime', 'openai-insecure-api-key.sk-test'])
    h.session.close()
  })

  it('falls back with buffered audio when the socket errors before ready', async () => {
    const h = start()
    await tick()
    h.session.sendPcm(pcm(320, 1000))
    const ws = FakeSocket.instances[0]
    ws.error()
    expect(h.session.state).toBe('fallback')
    expect(h.fallbacks).toHaveLength(1)
    expect(h.fallbacks[0].buffered).toHaveLength(1)
    expect(h.fallbacks[0].fatal).toBe(false)
    expect(ws.closed).toBe(true)
  })

  it('falls back when the server rejects session.update before session.updated', async () => {
    const h = start()
    await tick()
    const ws = FakeSocket.instances[0]
    ws.open()
    ws.message({ type: 'error', error: { type: 'invalid_request_error', message: 'Invalid model: foo' } })
    expect(h.session.state).toBe('fallback')
    expect(h.fallbacks).toHaveLength(1)
    expect(h.fallbacks[0].reason).toContain('Invalid model: foo')
  })

  it('falls back when the socket disconnects after it was live', async () => {
    const { ws, session, fallbacks } = await startLive()
    ws.serverClose()
    expect(session.state).toBe('fallback')
    expect(fallbacks).toHaveLength(1)
    expect(fallbacks[0].reason).toContain('끊겨')
  })

  it('falls back when the connection hangs (timeout)', async () => {
    const h = start({ connectTimeoutMs: 20 })
    await tick()
    await tick(40)
    expect(h.session.state).toBe('fallback')
    expect(h.fallbacks).toHaveLength(1)
    expect(h.fallbacks[0].reason).toContain('시간이 초과')
  })

  it('does not call onFallback after an explicit close', async () => {
    const { session, fallbacks, ws } = await startLive()
    session.close()
    expect(ws.closed).toBe(true)
    expect(session.state).toBe('closed')
    expect(fallbacks).toHaveLength(0)
  })
})
