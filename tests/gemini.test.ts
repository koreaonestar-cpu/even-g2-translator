import { describe, expect, it } from 'vitest'
import {
  buildAudioRequest,
  buildPrompt,
  buildTextRequest,
  describeGeminiError,
  parseResponse,
  parseResultJson,
  toBase64,
  toWav,
  translateText,
  translateUtterance,
} from '../src/gemini'

const RESULT = {
  language: 'ko',
  original: '이거 얼마예요?',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyin_numeric: 'zhe4ge5 duo1shao3 qian2',
  reading_hangul: '',
  reading_romaji: '',
  reading_ipa: '',
}

function okResponse(json: unknown, status = 200): Response {
  return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })
}

function geminiOk(result: Record<string, unknown>): Response {
  return okResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] })
}

describe('prompt', () => {
  it('mentions the target language and asks for pinyin + tone numbers', () => {
    const zh = buildPrompt('zh')
    expect(zh).toContain('Simplified Chinese')
    expect(zh).toContain('"pinyin"')
    expect(zh).toContain('"pinyin_numeric"')
    expect(zh).toContain('"reading_romaji"')
  })

  it('mentions Japanese and English when selected', () => {
    expect(buildPrompt('ja')).toContain('Japanese')
    expect(buildPrompt('ja')).toContain('"reading_romaji"')
    expect(buildPrompt('en')).toContain('English')
    expect(buildPrompt('en')).toContain('"reading_ipa"')
    expect(buildPrompt('en', true)).toContain('Return ONLY a JSON object')
  })
})

describe('request building', () => {
  it('wraps audio as base64 WAV with a JSON response schema', () => {
    const pcm = new Int16Array([0, 1000, -1000, 32767])
    const wav = toWav(pcm)
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF')
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE')
    expect(wav.length).toBe(44 + pcm.length * 2)
    expect(atob(toBase64(wav)).length).toBe(wav.length)

    const req = buildAudioRequest(toBase64(wav), 'zh') as {
      contents: { parts: unknown[] }[]
      generationConfig: { responseSchema: { required: string[] } }
    }
    expect(req.contents[0].parts.length).toBe(2)
    expect(req.generationConfig.responseSchema.required).toContain('pinyin_numeric')
  })

  it('builds a text request for typed Korean', () => {
    const req = buildTextRequest('이거 얼마예요?', 'en') as { contents: { parts: { text: string }[] }[] }
    expect(req.contents[0].parts[0].text).toContain('Typed Korean utterance: 이거 얼마예요?')
    expect(req.contents[0].parts[0].text).toContain('English')
  })
})

describe('parseResponse', () => {
  it('reads the JSON result', () => {
    const r = parseResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify(RESULT) }] } }] })
    expect(r.language).toBe('ko')
    expect(r.translation).toBe('这个多少钱？')
    expect(r.pinyin).toBe('zhège duōshǎo qián')
    expect(r.pinyinNumeric).toBe('zhe4ge5 duo1shao3 qian2')
  })

  it('returns an empty result for none / broken output', () => {
    expect(parseResponse({}).language).toBe('none')
    expect(parseResponse({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }).language).toBe('none')
    expect(parseResultJson(JSON.stringify({ ...RESULT, language: 'none' })).translation).toBe('')
  })

  it('strips markdown fences', () => {
    const fenced = '```json\n' + JSON.stringify({ ...RESULT, language: 'target', original: '你好', translation: '안녕하세요' }) + '\n```'
    const r = parseResultJson(fenced)
    expect(r.language).toBe('target')
    expect(r.translation).toBe('안녕하세요')
  })

  it('lowercases pinyin', () => {
    const r = parseResultJson(JSON.stringify({ ...RESULT, pinyin: 'WǑ XIǍNG', pinyin_numeric: 'WO3 XIANG3' }))
    expect(r.pinyin).toBe('wǒ xiǎng')
    expect(r.pinyinNumeric).toBe('wo3 xiang3')
  })
})

describe('errors', () => {
  it('marks bad keys and missing models as fatal, rate limits as retryable', () => {
    expect(describeGeminiError(403, 'API key not valid').fatal).toBe(true)
    expect(describeGeminiError(400, 'API_KEY_INVALID').fatal).toBe(true)
    expect(describeGeminiError(429, 'quota').fatal).toBe(false)
    expect(describeGeminiError(404, 'models/x is not found').fatal).toBe(true)
    expect(describeGeminiError(503, 'unavailable').fatal).toBe(false)
  })
})

describe('calling the API', () => {
  it('falls back to the next model when one is not found (404)', async () => {
    const urls: string[] = []
    const fakeFetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input))
      if (urls.length === 1) return okResponse({ error: { message: 'models/gemini-2.5-flash is not found' } }, 404)
      return geminiOk(RESULT)
    }) as typeof fetch

    const r = await translateText('이거 얼마예요?', { apiKey: 'k', model: 'gemini-2.5-flash', target: 'zh', fetchFn: fakeFetch })
    expect(r.translation).toBe('这个多少钱？')
    expect(urls.length).toBe(2)
    expect(urls[0]).toContain('/models/gemini-2.5-flash:generateContent')
    expect(urls[1]).toContain('/models/gemini-2.0-flash:generateContent')
  })

  it('throws a fatal error on an invalid key without retrying models', async () => {
    let calls = 0
    const fakeFetch = (async () => {
      calls++
      return okResponse({ error: { message: 'API key not valid. Please pass a valid API key.' } }, 400)
    }) as typeof fetch
    await expect(
      translateUtterance(new Int16Array(160), { apiKey: 'bad', target: 'zh', fetchFn: fakeFetch }),
    ).rejects.toMatchObject({ fatal: true })
    expect(calls).toBe(1)
  })
})
