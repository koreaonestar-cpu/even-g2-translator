import { describe, expect, it } from 'vitest'
import {
  OpenAIError,
  buildChatPrompt,
  buildTranscriptionPrompt,
  describeOpenAIError,
  filterTranscription,
  isIgnorableTranscription,
  maxTokensFor,
  transcribeWav,
  translateTextOpenAI,
  translateUtteranceOpenAI,
} from '../src/openai'
import { buildPrompt } from '../src/gemini'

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
  it('keeps chat decoding fast and bounded: temperature 0, tight max_tokens, compact prompt', async () => {
    const bodies: Record<string, unknown>[] = []
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return chatOk(KO_TO_ZH)
    }) as typeof fetch

    await translateTextOpenAI('이거 얼마예요?', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(bodies[0].temperature).toBe(0)
    expect(bodies[0].max_tokens).toBe(maxTokensFor('이거 얼마예요?'))
    expect(bodies[0].max_tokens).toBeGreaterThanOrEqual(180)
    expect(bodies[0].max_tokens).toBeLessThanOrEqual(480)
    const system = (bodies[0].messages as { content: string }[])[0].content
    expect(system).toContain('translate INTO natural Korean')
    expect(system).toContain('translate INTO Simplified Chinese')
    expect(system).toContain('MUST NOT be Chinese, Japanese or English')
    expect(system).toContain('Return ONLY a JSON object')
    expect(system).toContain('"pinyin_numeric"')
    // Shorter than the full Gemini prompt (fewer prefill tokens).
    expect(system.length).toBeLessThan(buildPrompt('zh', true).length)
  })

  it('grows max_tokens with the sentence and caps it for runaway output', () => {
    expect(maxTokensFor('안녕')).toBe(180)
    expect(maxTokensFor('이거 얼마예요?')).toBeGreaterThanOrEqual(180)
    expect(maxTokensFor('가'.repeat(45))).toBeGreaterThan(300)
    expect(maxTokensFor('가'.repeat(500))).toBe(480)
  })

  it('builds compact chat prompts for every target language', () => {
    expect(buildChatPrompt('ja')).toContain('Japanese')
    expect(buildChatPrompt('ja')).toContain('"reading_romaji"')
    expect(buildChatPrompt('ja')).not.toContain('Simplified Chinese')
    expect(buildChatPrompt('en')).toContain('English')
    expect(buildChatPrompt('en')).toContain('"reading_ipa"')
  })

  it('also bounds the repair call with temperature 0 and max_tokens', async () => {
    const bodies: Record<string, unknown>[] = []
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
      return bodies.length === 1 ? chatOk(ZH_MISLABELLED) : chatOk(ZH_TO_KO)
    }) as typeof fetch
    await translateTextOpenAI('这个多少钱？', { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(bodies.length).toBe(2)
    expect(bodies[1].temperature).toBe(0)
    expect(bodies[1].max_tokens).toBe(maxTokensFor('这个多少钱？'))
  })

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

  it('transcribeWav posts a WAV file, the STT model and a script-aware prompt hint', async () => {
    let seen: FormData | null = null
    const fakeFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.body as FormData
      return jsonResponse({ text: '你好' })
    }) as typeof fetch
    const text = await transcribeWav(new Int16Array([1, 2, 3]), { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(text).toBe('你好')
    expect(seen).toBeInstanceOf(FormData)
    expect(seen!.get('model')).toBe('gpt-4o-mini-transcribe')
    const prompt = String(seen!.get('prompt') ?? '')
    expect(prompt).toContain('Korean speaker')
    expect(prompt).toContain('Simplified Chinese')
    expect(prompt).toContain('Hangul')
    expect(prompt).toContain('Arabic')
    expect(prompt).toContain('Cyrillic')
  })

  it('builds a target-specific prompt hint for Japanese and English', () => {
    expect(buildTranscriptionPrompt('ja')).toContain('Japanese')
    expect(buildTranscriptionPrompt('ja')).toContain('Korean speaker')
    expect(buildTranscriptionPrompt('ja')).not.toContain('Simplified Chinese')
    expect(buildTranscriptionPrompt('en')).toContain('English')
    expect(buildTranscriptionPrompt('en')).not.toContain('Japanese')
  })

  it('describes API errors as before', () => {
    expect(describeOpenAIError(401, '').fatal).toBe(true)
    expect(describeOpenAIError(429, '').fatal).toBe(true)
    expect(describeOpenAIError(500, '').fatal).toBe(false)
    expect(new OpenAIError('x', true).name).toBe('OpenAIError')
  })
})

describe('STT hallucination filter', () => {
  it('drops third-language hallucinations seen on the device', () => {
    // Screenshot 2026-12-20: túrka. / Летошо. / توفر مو
    expect(filterTranscription('túrka.', 'zh')).toBe('')
    expect(filterTranscription('Летошо.', 'zh')).toBe('')
    expect(filterTranscription('توفر مو', 'zh')).toBe('')
    expect(filterTranscription('Лето.', 'zh')).toBe('')
    expect(filterTranscription('नमस्ते', 'zh')).toBe('')
    expect(filterTranscription('Γεια σου', 'en')).toBe('')
    // Even a mix is dropped when the foreign script appears at all.
    expect(filterTranscription('이거 Летошо', 'zh')).toBe('')
  })

  it('keeps Korean and target-language speech, including mixed English words', () => {
    expect(filterTranscription('이거 얼마예요?', 'zh')).toBe('이거 얼마예요?')
    expect(filterTranscription('这个多少钱？', 'zh')).toBe('这个多少钱？')
    expect(filterTranscription('这个 Nike 的多少钱？', 'zh')).toBe('这个 Nike 的多少钱？')
    expect(filterTranscription('我做 OEM 的', 'zh')).toBe('我做 OEM 的')
    expect(filterTranscription('これはいくらですか？', 'ja')).toBe('これはいくらですか？')
    expect(filterTranscription('이거 얼마예요?', 'ja')).toBe('이거 얼마예요?')
    expect(filterTranscription('How much is this?', 'en')).toBe('How much is this?')
    expect(filterTranscription('이거 얼마예요?', 'en')).toBe('이거 얼마예요?')
  })

  it('drops text made mostly of scripts unrelated to Korean and the target language', () => {
    expect(isIgnorableTranscription('How much is this?', 'zh')).toBe(true)
    expect(isIgnorableTranscription('How much is this?', 'ja')).toBe(true)
    expect(isIgnorableTranscription('这个多少钱？', 'en')).toBe(true)
    expect(isIgnorableTranscription('これはいくらですか？', 'zh')).toBe(true)
    expect(isIgnorableTranscription('Thank you 啊', 'zh')).toBe(true)
    expect(filterTranscription('12345', 'zh')).toBe('')
    expect(filterTranscription('...', 'zh')).toBe('')
  })

  it('drops typical silence/noise hallucinations', () => {
    expect(filterTranscription('Thank you for watching!', 'en')).toBe('')
    expect(filterTranscription('Thanks for watching.', 'zh')).toBe('')
    expect(filterTranscription('Please subscribe to my channel', 'en')).toBe('')
    expect(filterTranscription('시청해 주셔서 감사합니다', 'zh')).toBe('')
    expect(filterTranscription('구독과 좋아요 부탁드립니다', 'zh')).toBe('')
    expect(filterTranscription('ご視聴ありがとうございました', 'ja')).toBe('')
    expect(filterTranscription('请不吝点赞 订阅 转发', 'zh')).toBe('')
    expect(filterTranscription('Продолжение следует...', 'zh')).toBe('')
    expect(filterTranscription('[Music]', 'en')).toBe('')
    expect(filterTranscription('(웃음)', 'zh')).toBe('')
    expect(filterTranscription('♪ ... ♪', 'zh')).toBe('')
    expect(filterTranscription('Thank you. Thank you. Thank you.', 'en')).toBe('')
    expect(filterTranscription('music', 'zh')).toBe('')
  })

  it('does not call chat/completions when STT returns a hallucination', async () => {
    const urls: string[] = []
    const sttTexts = ['túrka.', 'Летошо.', 'توفر مو']
    for (const sttText of sttTexts) {
      const fakeFetch = (async (input: RequestInfo | URL) => {
        const url = String(input)
        urls.push(url)
        if (url.endsWith('/audio/transcriptions')) return jsonResponse({ text: sttText })
        throw new Error('chat/completions must not be called for filtered noise')
      }) as typeof fetch
      const r = await translateUtteranceOpenAI(new Int16Array(160), { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
      expect(r.language).toBe('none')
      expect(r.original).toBe('')
      expect(r.translation).toBe('')
    }
    expect(urls.every((u) => u.endsWith('/audio/transcriptions'))).toBe(true)
  })

  it('translates real Chinese speech after the STT prompt + filter', async () => {
    let prompt = ''
    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/audio/transcriptions')) {
        prompt = String((init?.body as FormData).get('prompt') ?? '')
        return jsonResponse({ text: '这个多少钱？' })
      }
      return chatOk(ZH_TO_KO)
    }) as typeof fetch
    const r = await translateUtteranceOpenAI(new Int16Array(160), { apiKey: 'k', target: 'zh', fetchFn: fakeFetch })
    expect(prompt).toContain('Simplified Chinese')
    expect(r.language).toBe('target')
    expect(r.translation).toBe('이거 얼마예요?')
  })
})
