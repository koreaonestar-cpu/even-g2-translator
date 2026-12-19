// Picks the pronunciation line to display for an entry, according to the
// target language and the user's chosen notation.

import { missingGlyphs, toneMarksToNumbers } from './pinyin'
import type { Settings } from './settings'
import type { TranslationResult } from './types'

export function pickPronunciation(
  r: TranslationResult,
  s: Settings,
  advW?: (cp: number) => number,
): string {
  const any = (t: string) => t.trim()

  if (s.target === 'zh') {
    const marks = any(r.pinyin)
    const nums = any(r.pinyinNumeric)
    if (s.pronZh === 'numbers') {
      if (nums) return nums
      if (marks) return toneMarksToNumbers(marks)
      return any(r.readingHangul)
    }
    if (marks) {
      // Any tone-marked glyph the glasses font cannot draw → numeric fallback.
      if (advW && missingGlyphs(marks, advW).length) return nums || toneMarksToNumbers(marks)
      return marks
    }
    return nums || any(r.readingHangul)
  }

  if (s.target === 'ja') {
    const list = s.pronJa === 'romaji' ? [r.readingRomaji, r.readingHangul] : [r.readingHangul, r.readingRomaji]
    return list.map(any).find(Boolean) ?? ''
  }

  // English: the pronunciation line can be turned off.
  if (s.pronEn === 'off') return ''
  const list = s.pronEn === 'ipa' ? [r.readingIpa, r.readingHangul] : [r.readingHangul, r.readingIpa]
  return list.map(any).find(Boolean) ?? ''
}
