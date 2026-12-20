// Google Gemini: one finished utterance (audio, or typed Korean text) in,
// transcription + translation + pronunciation out. Uses the plain
// generateContent REST call, which allows browser requests (CORS) with a key
// from aistudio.google.com.

import { applyRepair, normalizeResult, type RepairDirection } from './language'
import { SAMPLE_RATE } from './vad'
import { EMPTY_RESULT, type EngineError, type SpeechLang, type TargetLang, type TranslationResult } from './types'

export const GEMINI_DEFAULT_MODEL = 'gemini-2.5-flash'
/** Tried in order when the configured model answers 404 (retired / renamed). */
export const GEMINI_FALLBACK_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-flash-latest', 'gemini-flash-lite-latest']
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models'
const TIMEOUT_MS = 30000

export class GeminiError extends Error implements EngineError {
  constructor(
    message: string,
    readonly fatal: boolean,
  ) {
    super(message)
    this.name = 'GeminiError'
  }
}

const TARGET_NAME: Record<TargetLang, string> = {
  zh: 'Simplified Chinese (简体中文)',
  ja: 'Japanese (日本語)',
  en: 'English',
}

/** Example pair per target: Korean utterance → target translation. */
const EXAMPLE_KO_TO_TARGET: Record<TargetLang, string> = {
  zh: '"这个多少钱？"',
  ja: '"これはいくらですか？"',
  en: '"How much is this?"',
}

/** Example pair per target: foreign utterance → Korean translation. */
const EXAMPLE_FOREIGN: Record<TargetLang, string> = {
  zh: '"这个多少钱？"',
  ja: '"これはいくらですか？"',
  en: '"How much is this?"',
}

export const JSON_KEYS =
  '"language" ("ko" | "target" | "other" | "none"), "original", "translation", "pinyin", "pinyin_numeric", "reading_hangul", "reading_romaji", "reading_ipa"'

/**
 * The instructions sent to the model. The same text is used for audio and for
 * typed text, and by the OpenAI provider's chat step. The direction is chosen
 * strictly from the language of the utterance, so foreign speech is always
 * translated INTO Korean.
 */
export function buildPrompt(target: TargetLang, jsonOnly = false): string {
  const name = TARGET_NAME[target]
  const schemaLine = jsonOnly
    ? `\nReturn ONLY a JSON object with exactly these string keys: ${JSON_KEYS}. No markdown, no extra text.`
    : ''
  return `You are a two-way live interpreter between Korean and ${name}. TARGET LANGUAGE: ${name}.

You receive ONE short utterance. It may be Korean OR it may be ${name} OR another foreign language. FIRST decide the language from the actual words and their script — NEVER assume the utterance is Korean.

STEP 1 — "language", decided from the words you actually heard:
- "ko": the utterance is Korean (written in Hangul only, e.g. "이거 얼마예요?").
- "target": the utterance is ${name} (Chinese = Han characters without Hangul or kana; Japanese = kana; English = English words).
- "other": clear speech in any third language.
- "none": only silence, noise, music or unintelligible speech (then every other field must be "").

STEP 2 — "original": exact transcription of what was said, in the language spoken. Korean speech → Hangul; ${name} speech → ${name} script. Never translate "original".

STEP 3 — "translation". The direction depends ONLY on "language":
- If "language" is "ko" (Korean speech): translate INTO ${name}. "translation" must be written in ${name}, NOT in Korean.
  Example: original "이거 얼마예요?" → translation ${EXAMPLE_KO_TO_TARGET[target]}
- If "language" is "target" or "other" (foreign speech): translate INTO natural Korean (해요체). "translation" MUST be written in Hangul (한글) and MUST NOT be Chinese, Japanese or English.
  Example: original ${EXAMPLE_FOREIGN[target]} → translation "이거 얼마예요?"

STEP 4 — pronunciation fields describe the NON-KOREAN sentence only (the translation when "language" is "ko"; the original when "language" is "target" or "other"). Fill only the field(s) that fit TARGET LANGUAGE, the rest "":
   - "pinyin": Simplified Chinese pinyin with tone marks, ALL LOWERCASE, syllables separated by spaces, e.g. "wǒ xiǎng kàn zhège"
   - "pinyin_numeric": the same pinyin with a tone number after each syllable, neutral tone 5, e.g. "wo3 xiang3 kan4 zhe4ge5"
   - "reading_hangul": Korean-script pronunciation guide for Japanese or English, e.g. Japanese 私は冬が一番好きです → "와타시와 후유가 이치방 스키데스", English "I like winter the best" → "아이 라이크 윈터 더 베스트"
   - "reading_romaji": Hepburn romaji for Japanese, lowercase, e.g. "watashi wa fuyu ga ichiban suki desu"
   - "reading_ipa": IPA in slashes for English, e.g. "/aɪ laɪk ˈwɪntər ðə bɛst/"
   - If "language" is "other", put a Korean-script pronunciation of the original in "reading_hangul".
Keep the translation short and natural. No explanations.${schemaLine}`
}

/**
 * A second, forced-direction prompt used when the first answer had the wrong
 * language (e.g. Chinese speech whose "translation" came back in Chinese).
 */
export function buildRepairPrompt(target: TargetLang, direction: RepairDirection, original: string): string {
  const name = TARGET_NAME[target]
  const rules =
    direction === 'toKorean'
      ? `The sentence below is NOT Korean. Translate it INTO Korean.
- "language": "target" if it is ${name}, otherwise "other". NEVER "ko".
- "translation": a natural Korean translation in 해요체, written ONLY in Hangul (한글). It MUST contain Hangul. NEVER write the translation in Chinese, Japanese or English.
- Pronunciation fields describe the ORIGINAL sentence in its own language (pinyin for Chinese; reading_hangul/romaji for Japanese; reading_hangul/ipa for English; reading_hangul for any other language).`
      : `The sentence below is Korean. Translate it INTO ${name}.
- "language": "ko".
- "translation": a natural, polite, conversational ${name} translation written in ${name}. It MUST NOT be Korean.
- Pronunciation fields describe the ${name} TRANSLATION (pinyin for Chinese; reading_hangul/romaji for Japanese; reading_hangul/ipa for English).`
  return `You are a live interpreter. TARGET LANGUAGE: ${name}.
${rules}
- "original": repeat the sentence below exactly, unchanged.

The sentence:
"""
${original}
"""

Return ONLY a JSON object with exactly these string keys: ${JSON_KEYS}. No markdown, no extra text.`
}

/** Wraps PCM s16le mono 16 kHz in a WAV header. */
export function toWav(pcm: Int16Array): Uint8Array {
  const dataLen = pcm.length * 2
  const buf = new ArrayBuffer(44 + dataLen)
  const v = new DataView(buf)
  const str = (off: number, s: string) => [...s].forEach((c, i) => v.setUint8(off + i, c.charCodeAt(0)))
  str(0, 'RIFF')
  v.setUint32(4, 36 + dataLen, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true) // PCM
  v.setUint16(22, 1, true) // mono
  v.setUint32(24, SAMPLE_RATE, true)
  v.setUint32(28, SAMPLE_RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, dataLen, true)
  new Int16Array(buf, 44).set(pcm)
  return new Uint8Array(buf)
}

export function toBase64(bytes: Uint8Array): string {
  let bin = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(bin)
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    language: { type: 'STRING', enum: ['ko', 'target', 'other', 'none'] },
    original: { type: 'STRING' },
    translation: { type: 'STRING' },
    pinyin: { type: 'STRING' },
    pinyin_numeric: { type: 'STRING' },
    reading_hangul: { type: 'STRING' },
    reading_romaji: { type: 'STRING' },
    reading_ipa: { type: 'STRING' },
  },
  required: [
    'language',
    'original',
    'translation',
    'pinyin',
    'pinyin_numeric',
    'reading_hangul',
    'reading_romaji',
    'reading_ipa',
  ],
}

function generationConfig() {
  return {
    temperature: 0.2,
    responseMimeType: 'application/json',
    responseSchema: RESPONSE_SCHEMA,
  }
}

export function buildAudioRequest(wavBase64: string, target: TargetLang): Record<string, unknown> {
  return {
    contents: [
      {
        role: 'user',
        parts: [{ inlineData: { mimeType: 'audio/wav', data: wavBase64 } }, { text: buildPrompt(target) }],
      },
    ],
    generationConfig: generationConfig(),
  }
}

export function buildTextRequest(text: string, target: TargetLang): Record<string, unknown> {
  return {
    contents: [
      {
        role: 'user',
        parts: [{ text: `${buildPrompt(target)}\n\nTyped utterance (Korean or another language): ${text}` }],
      },
    ],
    generationConfig: generationConfig(),
  }
}

export function buildRepairRequest(
  target: TargetLang,
  direction: RepairDirection,
  original: string,
): Record<string, unknown> {
  return {
    contents: [
      {
        role: 'user',
        parts: [{ text: buildRepairPrompt(target, direction, original) }],
      },
    ],
    generationConfig: generationConfig(),
  }
}

function clean(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/** Reads the model's JSON out of a generateContent response. */
export function parseResponse(json: unknown): TranslationResult {
  const text = (json as { candidates?: { content?: { parts?: { text?: string }[] } }[] })?.candidates?.[0]?.content?.parts
    ?.map((p) => p.text ?? '')
    .join('')
  if (!text) return { ...EMPTY_RESULT }
  return parseResultJson(text)
}

/** Reads the flat JSON object the prompt asks for (shared with OpenAI). */
export function parseResultJson(text: string): TranslationResult {
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY_RESULT }
    raw = parsed as Record<string, unknown>
  } catch {
    // Some models wrap JSON in a markdown fence; grab the outer braces.
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return { ...EMPTY_RESULT }
    try {
      raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
    } catch {
      return { ...EMPTY_RESULT }
    }
  }
  const langs: SpeechLang[] = ['ko', 'target', 'other', 'none']
  const rawLang = typeof raw.language === 'string' ? raw.language.trim().toLowerCase() : ''
  // Accept case/alias variants the model may emit ("KO", "Chinese", "zh"…):
  // anything recognisably not Korean is treated as foreign speech and then
  // refined by script inference in normalizeResult().
  let language: SpeechLang
  if (langs.includes(rawLang as SpeechLang)) language = rawLang as SpeechLang
  else if (!rawLang) language = 'none'
  else language = 'other'
  if (language === 'none') return { ...EMPTY_RESULT }
  const original = clean(raw.original)
  const translation = clean(raw.translation)
  if (!original && !translation) return { ...EMPTY_RESULT }
  return {
    language,
    original,
    translation,
    pinyin: clean(raw.pinyin).toLowerCase(),
    pinyinNumeric: clean(raw.pinyin_numeric).toLowerCase(),
    readingHangul: clean(raw.reading_hangul),
    readingRomaji: clean(raw.reading_romaji).toLowerCase(),
    readingIpa: clean(raw.reading_ipa),
  }
}

export function describeGeminiError(status: number, message: string): GeminiError {
  if (/API key not valid|API_KEY_INVALID/i.test(message) || status === 401 || status === 403) {
    return new GeminiError('Gemini API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 429) {
    return new GeminiError('무료 사용량 한도에 걸렸습니다. 잠시 뒤 자동으로 다시 시도합니다.', false)
  }
  if (status === 404) {
    return new GeminiError(`모델을 찾을 수 없습니다. 설정의 모델 이름을 확인하세요. (${message})`, true)
  }
  if (status >= 500) {
    return new GeminiError(`Gemini 서버가 잠시 혼잡합니다 (${status}). 잠시 뒤 다시 시도합니다.`, false)
  }
  return new GeminiError(`Gemini 오류 ${status}: ${message}`, false)
}

function isModelNotFound(status: number, message: string): boolean {
  return status === 404 || /not found|not supported for generateContent|is not supported/i.test(message)
}

export interface GeminiCallOptions {
  apiKey: string
  model?: string
  target: TargetLang
  fetchFn?: typeof fetch
  timeoutMs?: number
}

async function fetchJson(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; statusText: string; json: Record<string, unknown> }> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetchFn(url, { ...init, signal: ctrl.signal })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    return { status: res.status, ok: res.ok, statusText: res.statusText, json }
  } finally {
    clearTimeout(timer)
  }
}

/** Sends one request body, stepping through fallback models on 404. */
async function callGemini(body: string, opts: GeminiCallOptions): Promise<TranslationResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const first = (opts.model ?? '').trim() || GEMINI_DEFAULT_MODEL
  const chain = [first, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== first)]
  let last: GeminiError | null = null
  for (const model of chain) {
    let out: Awaited<ReturnType<typeof fetchJson>>
    try {
      out = await fetchJson(
        fetchFn,
        `${ENDPOINT}/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.apiKey },
          body,
        },
        opts.timeoutMs ?? TIMEOUT_MS,
      )
    } catch {
      throw new GeminiError('인터넷 연결을 확인하세요.', false)
    }
    if (out.ok) return parseResponse(out.json)
    const errObj = (out.json as { error?: { message?: string } })?.error
    const msg = errObj?.message ?? out.statusText ?? ''
    const err = describeGeminiError(out.status, msg)
    last = err
    if (!isModelNotFound(out.status, msg)) throw err
    // Model missing/retired: try the next name in the chain.
  }
  throw last ?? new GeminiError('Gemini 모델을 찾을 수 없습니다.', true)
}

/**
 * Normalises the first answer and, when its direction/language is wrong (e.g.
 * Chinese speech "translated" into Chinese), asks once more with a forced
 * direction. Falls back to the normalised first answer if the repair fails.
 */
async function interpret(body: string, opts: GeminiCallOptions): Promise<TranslationResult> {
  const first = normalizeResult(await callGemini(body, opts), opts.target)
  if (!first.repair) return first.result
  try {
    const repairedBody = JSON.stringify(buildRepairRequest(opts.target, first.repair, first.result.original))
    const repaired = normalizeResult(await callGemini(repairedBody, opts), opts.target).result
    return applyRepair(first.result, repaired, first.repair, opts.target)
  } catch {
    return first.result
  }
}

export async function translateUtterance(
  pcm: Int16Array,
  opts: GeminiCallOptions,
): Promise<TranslationResult> {
  const body = JSON.stringify(buildAudioRequest(toBase64(toWav(pcm)), opts.target))
  return interpret(body, opts)
}

/** Typed text (Korean or foreign) → translation + pronunciation (no audio). */
export async function translateText(text: string, opts: GeminiCallOptions): Promise<TranslationResult> {
  const body = JSON.stringify(buildTextRequest(text, opts.target))
  return interpret(body, opts)
}
