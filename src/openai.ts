// OpenAI provider (optional alternative to Gemini):
// 1) /v1/audio/transcriptions turns the utterance into text,
// 2) /v1/chat/completions returns the same JSON as the Gemini schema.

import { buildPrompt, buildRepairPrompt, parseResultJson, toWav } from './gemini'
import { applyRepair, countScripts, normalizeResult } from './language'
import { EMPTY_RESULT, type EngineError, type TargetLang, type TranslationResult } from './types'

export const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini'
export const OPENAI_DEFAULT_STT_MODEL = 'gpt-4o-mini-transcribe'
const API = 'https://api.openai.com/v1'
const TIMEOUT_MS = 30000

export class OpenAIError extends Error implements EngineError {
  constructor(
    message: string,
    readonly fatal: boolean,
  ) {
    super(message)
    this.name = 'OpenAIError'
  }
}

export interface OpenAICallOptions {
  apiKey: string
  model?: string
  sttModel?: string
  target: TargetLang
  fetchFn?: typeof fetch
  timeoutMs?: number
}

export function describeOpenAIError(status: number, message: string): OpenAIError {
  if (status === 401 || /Incorrect API key|invalid_api_key/i.test(message)) {
    return new OpenAIError('OpenAI API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 429 || /insufficient_quota/i.test(message)) {
    return new OpenAIError('OpenAI 사용량/잔액 한도에 걸렸습니다. 계정과 결제 상태를 확인하세요.', true)
  }
  if (status === 404) {
    return new OpenAIError(`OpenAI 모델을 찾을 수 없습니다. 설정의 모델 이름을 확인하세요. (${message})`, true)
  }
  if (status >= 500) {
    return new OpenAIError(`OpenAI 서버가 잠시 혼잡합니다 (${status}). 잠시 뒤 다시 시도합니다.`, false)
  }
  return new OpenAIError(`OpenAI 오류 ${status}: ${message}`, false)
}

async function withTimeout(fetchFn: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
  return json?.error?.message ?? res.statusText ?? ''
}

const STT_LANGUAGE: Record<TargetLang, string> = {
  zh: 'Simplified Chinese (简体中文)',
  ja: 'Japanese (日本語)',
  en: 'English',
}

const STT_EXAMPLE: Record<TargetLang, string> = {
  zh: '这个多少钱？',
  ja: 'これはいくらですか？',
  en: 'How much is this?',
}

/**
 * Prompt hint for /v1/audio/transcriptions. Without it gpt-4o-mini-transcribe
 * guesses wildly on short or noisy clips (Turkish, Russian, Arabic…), so we
 * tell it up front that this is a Korean ↔ target-language conversation.
 */
export function buildTranscriptionPrompt(target: TargetLang): string {
  const name = STT_LANGUAGE[target]
  return (
    `This is a live conversation between a Korean speaker and a ${name} speaker. ` +
    `Transcribe the speech exactly as spoken: Korean in Hangul (한글), or ${name} (e.g. "${STT_EXAMPLE[target]}"). ` +
    `Mixing Korean, ${name} and English brand names or loanwords is normal. ` +
    `Never output Arabic, Cyrillic, Devanagari, Turkish, Spanish or any other language. ` +
    `If the audio is only background noise, silence, music or unintelligible sound, return an empty transcription.`
  )
}

/** Normalises text for matching hallucination phrases (lowercase, no spaces/punctuation/symbols). */
function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** Typical phrases Whisper-style models hallucinate on silence or noise (already normalised). */
const SILENCE_PHRASES = new Set([
  'thankyouforwatching',
  'thanksforwatching',
  'thankyouforsubscribing',
  'pleasesubscribe',
  'likeandsubscribe',
  'likesubscribe',
  'subscribetomychannel',
  'donotforgettosubscribe',
  'seeyouinthenextvideo',
  '시청해주셔서감사합니다',
  '영상을시청해주셔서감사합니다',
  '구독과좋아요',
  '구독과좋아요부탁드립니다',
  '좋아요와구독',
  '구독부탁드립니다',
  '다음영상에서만나요',
  'ご視聴ありがとうございました',
  'ご視聴いただきありがとうございました',
  'チャンネル登録お願いします',
  'チャンネル登録よろしくお願いします',
  '次の動画でお会いしましょう',
  '请不吝点赞订阅转发',
  '请不吝点赞订阅转发打赏',
  '字幕由amaraorg社区提供',
  '字幕志愿者',
  '谢谢观看',
  '感谢观看',
  '谢谢收看',
  '订阅我的频道',
  'спасибозапросмотр',
  'подписывайтесьнаканал',
  'подпишитесьнаканал',
  'продолжениеследует',
  'music',
  'musicplaying',
  'backgroundmusic',
  'applause',
  'laughter',
  'laughing',
  'silence',
  'inaudible',
  'indistinct',
  'cough',
  'coughing',
  'sneeze',
  '음악',
  '음악이재생됩니다',
  '음악이흐릅니다',
  '박수',
  '웃음',
  '音楽',
  '拍手',
  'музыка',
  'аплодисменты',
  'смех',
])

const SILENCE_PREFIXES = [
  'thankyouforwatching',
  'thanksforwatching',
  'thankyouforsubscribing',
  'pleasesubscribe',
  'subscribetomychannel',
  '시청해주셔서감사합니다',
  'субтитрысделал',
  'субтитрысоздавал',
  '字幕由',
]

/** `true` for bracketed sound tags like "[Music]", "(웃음)", "♪ ... ♪" or looped phrases. */
function isSilenceHallucination(text: string): boolean {
  const t = text.trim()
  if (!t) return true
  if (/^[\[(（【].*[\])）】]$/u.test(t)) return true
  const norm = normalizeForMatch(t)
  if (!norm) return true
  if (SILENCE_PHRASES.has(norm)) return true
  if (SILENCE_PREFIXES.some((p) => norm.startsWith(p))) return true
  // Looped output such as "Thank you. Thank you. Thank you."
  if (/^(.{1,14})\1{2,}$/u.test(norm)) return true
  return false
}

/**
 * True when an STT transcription must be dropped instead of translated:
 * - typical silence/noise hallucinations ("Thank you for watching", "[Music]"…)
 * - text with no letters at all (punctuation only)
 * - letters from scripts the conversation never uses (Arabic, Cyrillic, Devanagari…)
 * - text made up mostly of scripts unrelated to Korean and the current target language
 *   (e.g. Latin-only "túrka." while the target is Chinese)
 * Mixed Korean/Chinese speech with English brand names or loanwords is kept.
 */
export function isIgnorableTranscription(text: string, target: TargetLang): boolean {
  const t = text.trim()
  if (!t) return true
  if (isSilenceHallucination(t)) return true
  const c = countScripts(t)
  const letters = c.hangul + c.han + c.kana + c.latin + c.other
  if (letters === 0) return true
  if (c.other > 0) return true
  let related: number
  let unrelated: number
  if (target === 'zh') {
    related = c.hangul + c.han
    unrelated = c.kana + c.latin
  } else if (target === 'ja') {
    related = c.hangul + c.han + c.kana
    unrelated = c.latin
  } else {
    related = c.hangul + c.latin
    unrelated = c.han + c.kana
  }
  if (related === 0) return true
  // A stray target character does not make a sentence in another language valid.
  if (unrelated >= 4 && unrelated > related * 2) return true
  return false
}

/** Returns the transcription to translate, or '' when it is noise/hallucination. */
export function filterTranscription(text: string, target: TargetLang): string {
  const t = text.trim()
  return isIgnorableTranscription(t, target) ? '' : t
}

/** Audio → text via /v1/audio/transcriptions. Returns '' for filtered noise hallucinations. */
export async function transcribeWav(pcm: Int16Array, opts: OpenAICallOptions): Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch
  const wav = toWav(pcm)
  const copy = wav.slice()
  const form = new FormData()
  form.append('file', new Blob([copy.buffer], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', (opts.sttModel ?? '').trim() || OPENAI_DEFAULT_STT_MODEL)
  form.append('prompt', buildTranscriptionPrompt(opts.target))
  let res: Response
  try {
    res = await withTimeout(
      fetchFn,
      `${API}/audio/transcriptions`,
      { method: 'POST', headers: { Authorization: `Bearer ${opts.apiKey}` }, body: form },
      opts.timeoutMs ?? TIMEOUT_MS,
    )
  } catch {
    throw new OpenAIError('인터넷 연결을 확인하세요.', false)
  }
  if (!res.ok) throw describeOpenAIError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as { text?: string }
  return filterTranscription(String(json.text ?? ''), opts.target)
}

/** One chat/completions JSON call (system prompt + one user message). */
async function chatJson(
  opts: OpenAICallOptions,
  system: string,
  user: string,
): Promise<TranslationResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const model = (opts.model ?? '').trim() || OPENAI_DEFAULT_MODEL
  let res: Response
  try {
    res = await withTimeout(
      fetchFn,
      `${API}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      },
      opts.timeoutMs ?? TIMEOUT_MS,
    )
  } catch {
    throw new OpenAIError('인터넷 연결을 확인하세요.', false)
  }
  if (!res.ok) throw describeOpenAIError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[]
  }
  const content = json.choices?.[0]?.message?.content ?? ''
  if (!content.trim()) return { ...EMPTY_RESULT }
  return parseResultJson(content)
}

/** Text (Korean or foreign) → the translation JSON. */
export async function translateTextOpenAI(text: string, opts: OpenAICallOptions): Promise<TranslationResult> {
  const first = normalizeResult(
    await chatJson(opts, buildPrompt(opts.target, true), `Utterance (Korean or another language):\n${text}`),
    opts.target,
  )
  if (!first.repair) return first.result
  try {
    const repaired = normalizeResult(
      await chatJson(
        opts,
        buildRepairPrompt(opts.target, first.repair, first.result.original),
        `Sentence:\n${first.result.original}`,
      ),
      opts.target,
    ).result
    return applyRepair(first.result, repaired, first.repair, opts.target)
  } catch {
    return first.result
  }
}

export async function translateUtteranceOpenAI(
  pcm: Int16Array,
  opts: OpenAICallOptions,
): Promise<TranslationResult> {
  const text = await transcribeWav(pcm, opts)
  if (!text) return { ...EMPTY_RESULT }
  return translateTextOpenAI(text, opts)
}
