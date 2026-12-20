import { describe, expect, it } from 'vitest'
import {
  OpenAIError,
  describeOpenAIError,
  transcribeWav,
  translateTextOpenAI,
  translateUtteranceOpenAI,
} from '../src/openai'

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

function chatOk(result: Record<string, unknown>): Response {
  return jsonResponse({ choices: [{ message: { content: JSON.stringify(result) } }] })
}

describe('OpenAI prompt wiring', () => {
  it('sends the strict two-way prompt and accepts Korean speech → Chinese', async () => {
    const bodies: Record<string, unknown>[] = []
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return chatOk(KO_TO_ZH)
    }) as typeof fetch

    const r = await translateTextOpenAI('이거 얼마예요?', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(bodies.length).toBe(1)
    const messages = bodies[0].messages as { role: string; content: string }[]
    expect(messages[0].role).toBe('system')
    expect(messages[0].content).toContain('translate INTO natural Korean')
    expect(messages[0].content).toContain('translate INTO Simplified Chinese')
    expect(messages[1].content).toContain('이거 얼마예요?')
    expect(r.language).toBe('ko')
    expect(r.translation).toBe('这个多少钱？')
    expect(r.pinyin).toBe('zhège duōshǎo qián')
  })

  it('repairs Chinese speech that was labelled Korean and "translated" into Chinese', async () => {
    const bodies: Record<string, unknown>[] = []
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return bodies.length === 1 ? chatOk(ZH_MISLABELLED) : chatOk(ZH_TO_KO)
    }) as typeof fetch

    const r = await translateTextOpenAI('这个多少钱？', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(bodies.length).toBe(2)
    const repairMessages = bodies[1].messages as { role: string; content: string }[]
    expect(repairMessages[0].content).toContain('Translate it INTO Korean')
    expect(repairMessages[0].content).toContain('NEVER "ko"')
    expect(repairMessages[1].content).toContain('这个多少钱？')
    expect(r.language).toBe('target')
    expect(r.original).toBe('这个多少钱？')
    expect(r.translation).toBe('이거 얼마예요?')
    expect(r.pinyin).toBe('zhège duōshǎo qián')
  })

  it('repairs a translation returned in Chinese even when the language label is target', async () => {
    const bodies: Record<string, unknown>[] = []
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return bodies.length === 1 ? chatOk({ ...ZH_TO_KO, translation: '这个多少钱？' }) : chatOk(ZH_TO_KO)
    }) as typeof fetch

    const r = await translateTextOpenAI('这个多少钱？', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(bodies.length).toBe(2)
    expect(r.translation).toBe('이거 얼마예요?')
  })

  it('does not call the model again for correct foreign speech', async () => {
    let calls = 0
    const fakeFetch = (async () => {
      calls++
      return chatOk(ZH_TO_KO)
    }) as typeof fetch

    const r = await translateTextOpenAI('这个多少钱？', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(calls).toBe(1)
    expect(r.language).toBe('target')
    expect(r.translation).toBe('이거 얼마예요?')
  })

  it('never shows a Chinese string as the Korean translation when the repair call fails', async () => {
    let calls = 0
    const fakeFetch = (async () => {
      calls++
      if (calls === 1) return chatOk(ZH_MISLABELLED)
      // Second call hits a retryable quota error; it must not throw away the result.
      return jsonResponse({ error: { message: 'insufficient_quota' } }, 429)
    }) as typeof fetch

    const r = await translateTextOpenAI('这个多少钱？', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(calls).toBe(2)
    expect(r.language).toBe('target')
    expect(r.translation).toBe('')
  })
})

describe('OpenAI audio path', () => {
  it('transcribes Chinese audio then repairs the Chinese translation into Korean', async () => {
    const urls: string[] = []
    let chats = 0
    const fakeFetch = (async (input: RequestInfo | URL) => {
      const url = String(input)
      urls.push(url)
      if (url.endsWith('/audio/transcriptions')) return jsonResponse({ text: '这个多少钱？' })
      chats++
      return chats === 1 ? chatOk(ZH_MISLABELLED) : chatOk(ZH_TO_KO)
    }) as typeof fetch

    const r = await translateUtteranceOpenAI(new Int16Array(160), {
      apiKey: 'k',
      target: 'zh',
      fetchFn: fakeFetch,
    })
    expect(urls.filter((u) => u.endsWith('/audio/transcriptions')).length).toBe(1)
    expect(chats).toBe(2)
    expect(r.language).toBe('target')
    expect(r.original).toBe('这个多少钱？')
    expect(r.translation).toBe('이거 얼마예요?')
    expect(r.pinyin).toBe('zhège duōshǎo qián')
  })

  it('returns an empty result when the transcription is empty', async () => {
    const fakeFetch = (async () => jsonResponse({ text: '' })) as typeof fetch
    const r = await translateUtteranceOpenAI(new Int16Array(160), { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(r.language).toBe('none')
  })

  it('transcribeWav posts a WAV file and the STT model', async () => {
    let seen: FormData | null = null
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.body as FormData
      return jsonResponse({ text: '你好' })
    }) as typeof fetch
    const text = await transcribeWav(new Int16Array([1, 2, 3]), { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(text).toBe('你好')
    expect(seen).toBeInstanceOf(FormData)
    expect(seen!.get('model')).toBe('gpt-4o-mini-transcribe')
  })

  it('describes API errors as before', () => {
    expect(describeOpenAIError(401, '').fatal).toBe(true)
    expect(describeOpenAIError(429, '').fatal).toBe(true)
    expect(describeOpenAIError(500, '').fatal).toBe(false)
    expect(new OpenAIError('x', true).name).toBe('OpenAIError')
  })
})
