import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import { startStream, type StreamOptions } from '../src/stream'
import { GeminiError } from '../src/gemini'
import type { RealtimeCallbacks, RealtimeOptions, RealtimeSession } from '../src/openaiRealtime'
import type { TranslationResult } from '../src/types'

function pcm(samples: number, amp: number): Uint8Array {
  const a = new Int16Array(samples).fill(amp)
  return new Uint8Array(a.buffer)
}

const result: TranslationResult = {
  language: 'ko',
  original: '이거 얼마예요?',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
  readingHangul: '',
  readingRomaji: '',
  readingIpa: '',
}

describe('startStream', () => {
  it('delivers a translated utterance with its target language', async () => {
    const got: [TranslationResult, string][] = []
    const statuses: string[] = []
    const s = { ...DEFAULT_SETTINGS, geminiKey: 'k', target: 'zh' as const }
    const stream = startStream(
      { settings: s, translate: async () => result },
      {
        onResult: (r, t) => got.push([r, t]),
        onStatus: (st) => statuses.push(st),
        onBusy: () => {},
      },
    )
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(got.length).toBe(1)
    expect(got[0][1]).toBe('zh')
    expect(got[0][0].translation).toBe('这个多少钱？')
    expect(statuses[0]).toBe('live')
  })

  it('stops after a fatal error (bad key)', async () => {
    const errors: string[] = []
    let calls = 0
    const s = { ...DEFAULT_SETTINGS, geminiKey: 'bad', target: 'zh' as const }
    const stream = startStream(
      {
        settings: s,
        translate: async () => {
          calls++
          throw new GeminiError('Gemini API 키가 올바르지 않습니다.', true)
        },
      },
      {
        onResult: () => {},
        onStatus: (st, msg) => {
          if (st === 'error') errors.push(msg ?? '')
        },
        onBusy: () => {},
      },
    )
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls).toBe(1)
    expect(errors.length).toBe(1)
  })

  it('reports an error right away when no key is set', () => {
    const errors: string[] = []
    const stream = startStream(
      { settings: { ...DEFAULT_SETTINGS, geminiKey: '', openaiKey: '' } },
      { onResult: () => {}, onStatus: (st, msg) => st === 'error' && errors.push(msg ?? ''), onBusy: () => {} },
    )
    expect(errors.length).toBe(1)
    stream.close()
  })
})

function fakeRealtime() {
  const sessions: { opts: RealtimeOptions; cb: RealtimeCallbacks; sent: Uint8Array[]; closed: boolean }[] = []
  const connectRealtime: StreamOptions['connectRealtime'] = (opts, cb) => {
    const s = { opts, cb, sent: [] as Uint8Array[], closed: false }
    sessions.push(s)
    const session: RealtimeSession = {
      get state() {
        return s.closed ? 'closed' : 'live'
      },
      sendPcm(chunk) {
        s.sent.push(chunk)
      },
      setPaused() {},
      close() {
        s.closed = true
      },
    }
    return session
  }
  return { connectRealtime, sessions }
}

const openaiSettings = { ...DEFAULT_SETTINGS, provider: 'openai' as const, openaiKey: 'sk-1', target: 'zh' as const }

describe('startStream — OpenAI Realtime path', () => {
  it('streams mic audio to the Realtime session and delivers its result', () => {
    const { connectRealtime, sessions } = fakeRealtime()
    const got: [TranslationResult, string][] = []
    const stream = startStream(
      { settings: openaiSettings, connectRealtime },
      { onResult: (r, t) => got.push([r, t]), onStatus: () => {}, onBusy: () => {} },
    )
    expect(sessions).toHaveLength(1)
    expect(sessions[0].opts.apiKey).toBe('sk-1')
    expect(sessions[0].opts.model).toBe('gpt-realtime-2.1-mini')
    expect(sessions[0].opts.target).toBe('zh')
    stream.sendPcm(pcm(640, 3000))
    expect(sessions[0].sent).toHaveLength(1)
    sessions[0].cb.onResult(result)
    expect(got).toHaveLength(1)
    expect(got[0][1]).toBe('zh')
    expect(got[0][0].translation).toBe('这个多少钱？')
    stream.close()
    expect(sessions[0].closed).toBe(true)
  })

  it('falls back to the HTTP path when Realtime fails and replays the buffered audio', async () => {
    const { connectRealtime, sessions } = fakeRealtime()
    const got: TranslationResult[] = []
    const statuses: [string, string | undefined][] = []
    let calls = 0
    const stream = startStream(
      { settings: openaiSettings, connectRealtime, translate: async () => (calls++, result) },
      {
        onResult: (r) => got.push(r),
        onStatus: (st, m) => statuses.push([st, m]),
        onBusy: () => {},
      },
    )
    // Speech arrives while the WebSocket is still connecting → held by the connector.
    for (let i = 0; i < 5; i++) stream.sendPcm(pcm(1600, 3000))
    expect(sessions[0].sent).toHaveLength(5)
    const buffered = sessions[0].sent.splice(0)
    sessions[0].cb.onFallback('실시간 연결 오류로 기존 방식으로 전환합니다.', buffered, false)
    // HTTP mode: the replayed speech + trailing silence ends the utterance.
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls).toBe(1)
    expect(got).toHaveLength(1)
    expect(got[0].translation).toBe('这个多少钱？')
    expect(statuses.some(([st]) => st === 'fallback')).toBe(true)
    expect(statuses[statuses.length - 1][0]).toBe('live')
    stream.close()
  })

  it('stops with the error when Realtime reports a fatal error (bad key / quota)', async () => {
    const { connectRealtime, sessions } = fakeRealtime()
    const errors: string[] = []
    let calls = 0
    const stream = startStream(
      { settings: openaiSettings, connectRealtime, translate: async () => (calls++, result) },
      {
        onResult: () => {},
        onStatus: (st, msg) => st === 'error' && errors.push(msg ?? ''),
        onBusy: () => {},
      },
    )
    sessions[0].cb.onFallback('OpenAI API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', [], true)
    expect(errors).toEqual(['OpenAI API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.'])
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 20))
    expect(calls).toBe(0)
    stream.close()
  })

  it('uses the HTTP path directly when the realtime toggle is off', async () => {
    const { connectRealtime, sessions } = fakeRealtime()
    const got: TranslationResult[] = []
    const stream = startStream(
      {
        settings: { ...openaiSettings, openaiRealtime: false },
        connectRealtime,
        translate: async () => result,
      },
      { onResult: (r) => got.push(r), onStatus: () => {}, onBusy: () => {} },
    )
    expect(sessions).toHaveLength(0)
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(got).toHaveLength(1)
    stream.close()
  })
})
