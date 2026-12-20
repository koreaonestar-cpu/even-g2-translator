// Script-based language checks and result normalisation.
//
// The model is asked for a two-way interpretation (Korean ↔ target language),
// but it sometimes labels foreign speech as "ko" (the prompt frames the user
// as a Korean speaker) and then "translates" Chinese into Chinese, or returns a
// Chinese/Japanese/English string in `translation` for foreign speech. These
// pure helpers catch that from the script of `original` / `translation`, turn
// the direction around when needed, and tell the provider whether a follow-up
// repair call is needed.

import { EMPTY_RESULT, type SpeechLang, type TargetLang, type TranslationResult } from './types'

export interface ScriptCounts {
  hangul: number
  han: number
  kana: number
  latin: number
  /** Letters from any other script (Arabic, Cyrillic, Devanagari, Greek, Thai…). */
  other: number
}

const UNICODE_LETTER = /\p{L}/u

/** Counts characters by script family. Numbers, spaces and punctuation are ignored. */
export function countScripts(text: string): ScriptCounts {
  const c: ScriptCounts = { hangul: 0, han: 0, kana: 0, latin: 0, other: 0 }
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0
    if (
      (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul syllables
      (cp >= 0x1100 && cp <= 0x11ff) || // Hangul Jamo
      (cp >= 0x3130 && cp <= 0x318f) // Hangul compatibility Jamo
    ) {
      c.hangul++
    } else if (
      (cp >= 0x4e00 && cp <= 0x9fff) || // CJK Unified Ideographs
      (cp >= 0x3400 && cp <= 0x4dbf) || // Extension A
      (cp >= 0xf900 && cp <= 0xfaff) // Compatibility Ideographs
    ) {
      c.han++
    } else if (
      (cp >= 0x3040 && cp <= 0x30ff) || // Hiragana + Katakana
      (cp >= 0xff66 && cp <= 0xff9d) // Halfwidth Katakana
    ) {
      c.kana++
    } else if (
      (cp >= 0x41 && cp <= 0x5a) ||
      (cp >= 0x61 && cp <= 0x7a) ||
      (cp >= 0xc0 && cp <= 0x24f) // Latin-1 Supplement / Extended letters
    ) {
      c.latin++
    } else if (UNICODE_LETTER.test(ch)) {
      c.other++
    }
  }
  return c
}

export function hasHangul(text: string): boolean {
  return countScripts(text).hangul > 0
}

/** True when the text reads as a Korean sentence (Hangul is present). */
export function looksKorean(text: string): boolean {
  return hasHangul(text)
}

/**
 * Best guess at the language of a spoken/typed utterance from its script.
 * Returns null when the text has no letters to judge by (e.g. only numbers).
 */
export function inferSpeechLanguage(original: string, target: TargetLang): Exclude<SpeechLang, 'none'> | null {
  const c = countScripts(original)
  if (c.hangul > 0) return 'ko'
  if (c.kana > 0) return target === 'ja' ? 'target' : 'other'
  if (c.han > 0) return target === 'zh' ? 'target' : 'other'
  if (c.latin > 0) return target === 'en' ? 'target' : 'other'
  return null
}

/** Korean speech → the translation must be in the selected target language. */
export function isTargetTranslation(text: string, target: TargetLang): boolean {
  const t = text.trim()
  if (!t) return false
  const c = countScripts(t)
  if (c.hangul > 0) return false // still Korean: not translated into the target
  if (target === 'zh') return c.han > 0
  if (target === 'ja') return c.kana > 0 || c.han > 0
  return c.latin > 0
}

/** Foreign speech → the translation must be Korean (written in Hangul). */
export function isKoreanTranslation(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  return hasHangul(t)
}

/** Whether the pronunciation fields for the target language were filled in. */
export function hasPronunciation(r: TranslationResult, target: TargetLang): boolean {
  if (target === 'zh') return !!(r.pinyin.trim() || r.pinyinNumeric.trim() || r.readingHangul.trim())
  if (target === 'ja') return !!(r.readingHangul.trim() || r.readingRomaji.trim())
  return !!(r.readingHangul.trim() || r.readingIpa.trim())
}

export type RepairDirection = 'toKorean' | 'toTarget'

export interface NormalizedResult {
  result: TranslationResult
  /** Follow-up direction to force, or null when the result is already valid. */
  repair: RepairDirection | null
}

/**
 * Fixes the direction/language of a model result before it reaches the screen.
 *
 * - Foreign speech mislabelled "ko" (no Hangul in `original`) is turned back
 *   into "target"/"other".
 * - Korean speech with Hangul in `original` is labelled "ko".
 * - A translation in the wrong language is cleared (never shown as the Korean
 *   translation when it is actually Chinese etc.) and a repair is requested.
 */
export function normalizeResult(input: TranslationResult, target: TargetLang): NormalizedResult {
  const original = input.original.trim()
  const translation = input.translation.trim()
  if (input.language === 'none' || (!original && !translation)) {
    return { result: { ...EMPTY_RESULT, language: 'none' }, repair: null }
  }

  const inferred = original ? inferSpeechLanguage(original, target) : null
  let language = input.language
  if (language === 'ko' && inferred && inferred !== 'ko') language = inferred
  else if (language !== 'ko' && inferred === 'ko') language = 'ko'
  else if (language === 'other' && inferred === 'target') language = 'target'

  const result: TranslationResult = { ...input, language, original, translation }

  if (language === 'ko') {
    const valid = isTargetTranslation(translation, target)
    const pronMissing = valid && !hasPronunciation(result, target)
    if (!valid || pronMissing) {
      return { result: valid ? result : { ...result, translation: '' }, repair: 'toTarget' }
    }
    return { result, repair: null }
  }

  // Foreign speech: the translation must be Korean and must not repeat the
  // foreign original.
  const valid = isKoreanTranslation(translation) && translation !== original
  const pronMissing = valid && !hasPronunciation(result, target)
  if (!valid || pronMissing) {
    return { result: valid ? result : { ...result, translation: '' }, repair: 'toKorean' }
  }
  return { result, repair: null }
}

/**
 * Merges a repair-call result into the normalised first result. Keeps the
 * first result untouched when the repair did not produce a valid translation.
 */
export function applyRepair(
  base: TranslationResult,
  repaired: TranslationResult,
  direction: RepairDirection,
  target: TargetLang,
): TranslationResult {
  const out: TranslationResult = { ...base }
  const t = repaired.translation.trim()
  const valid =
    direction === 'toKorean'
      ? isKoreanTranslation(t) && t !== base.original.trim()
      : isTargetTranslation(t, target)
  if (valid) out.translation = t

  // Pronunciation describes the non-Korean sentence in both directions.
  if (repaired.pinyin.trim()) out.pinyin = repaired.pinyin
  if (repaired.pinyinNumeric.trim()) out.pinyinNumeric = repaired.pinyinNumeric
  if (repaired.readingHangul.trim()) out.readingHangul = repaired.readingHangul
  if (repaired.readingRomaji.trim()) out.readingRomaji = repaired.readingRomaji
  if (repaired.readingIpa.trim()) out.readingIpa = repaired.readingIpa
  return out
}
