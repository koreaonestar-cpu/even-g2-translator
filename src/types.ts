// Shared types for the G2 translator (Korean → Chinese / Japanese / English).

export type TargetLang = 'zh' | 'ja' | 'en'

/** How pinyin tones are written on the lens. */
export type PronZh = 'marks' | 'numbers'
/** How Japanese pronunciation is written on the lens. */
export type PronJa = 'hangul' | 'romaji'
/** How English pronunciation is written on the lens ('off' hides the line). */
export type PronEn = 'hangul' | 'ipa' | 'off'

export type Provider = 'gemini' | 'openai'
export type MicSource = 'glasses' | 'phone' | 'browser'

/** What language the utterance itself was in. */
export type SpeechLang = 'ko' | 'target' | 'other' | 'none'

export interface TranslationResult {
  language: SpeechLang
  /** Exact transcription of what was said, in the language spoken. */
  original: string
  /** Korean → target language; anything else → Korean. */
  translation: string
  /** Chinese pinyin with tone marks, lowercase (e.g. "wǒ xiǎng kàn zhège"). */
  pinyin: string
  /** Same pinyin with tone numbers (e.g. "wo3 xiang3 kan4 zhe4ge5"). */
  pinyinNumeric: string
  /** Korean-script pronunciation guide for Japanese / English. */
  readingHangul: string
  /** Japanese Hepburn romaji. */
  readingRomaji: string
  /** English IPA. */
  readingIpa: string
}

export const EMPTY_RESULT: TranslationResult = {
  language: 'none',
  original: '',
  translation: '',
  pinyin: '',
  pinyinNumeric: '',
  readingHangul: '',
  readingRomaji: '',
  readingIpa: '',
}

export const TARGET_LABEL: Record<TargetLang, string> = {
  zh: '중국어',
  ja: '일본어',
  en: '영어',
}

export const TARGET_NATIVE: Record<TargetLang, string> = {
  zh: '简体中文',
  ja: '日本語',
  en: 'English',
}

export const TARGET_HTML_LANG: Record<TargetLang, string> = {
  zh: 'zh-CN',
  ja: 'ja',
  en: 'en',
}

export const TARGET_TTS_LANG: Record<TargetLang, string> = {
  zh: 'zh-CN',
  ja: 'ja-JP',
  en: 'en-US',
}

/** Errors thrown by the translation engines carry whether retrying is useless. */
export interface EngineError extends Error {
  fatal: boolean
}

export function isEngineError(e: unknown): e is EngineError {
  return (
    typeof e === 'object' &&
    e !== null &&
    'fatal' in e &&
    typeof (e as { fatal?: unknown }).fatal === 'boolean' &&
    e instanceof Error
  )
}
