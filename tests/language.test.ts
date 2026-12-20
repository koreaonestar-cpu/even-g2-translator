import { describe, expect, it } from 'vitest'
import {
  applyRepair,
  countScripts,
  hasPronunciation,
  inferSpeechLanguage,
  isKoreanTranslation,
  isTargetTranslation,
  normalizeResult,
} from '../src/language'
import type { TranslationResult } from '../src/types'

function result(over: Partial<TranslationResult> = {}): TranslationResult {
  return {
    language: 'ko',
    original: '',
    translation: '',
    pinyin: '',
    pinyinNumeric: '',
    readingHangul: '',
    readingRomaji: '',
    readingIpa: '',
    ...over,
  }
}

const CHINESE_UTTERANCE = result({
  language: 'ko', // model misclassification
  original: '这个多少钱？',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
})

const GOOD_FOREIGN = result({
  language: 'target',
  original: '这个多少钱？',
  translation: '이거 얼마예요?',
  pinyin: 'zhège duōshǎo qián',
  pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
})

describe('script detection', () => {
  it('counts Hangul, Han, kana and Latin separately', () => {
    expect(countScripts('이거 얼마예요?')).toMatchObject({ hangul: 6, han: 0, kana: 0, latin: 0 })
    expect(countScripts('这个多少钱？')).toMatchObject({ hangul: 0, han: 5, kana: 0, latin: 0 })
    expect(countScripts('これはいくらですか？')).toMatchObject({ hangul: 0, kana: 9 })
    expect(countScripts('How much?')).toMatchObject({ latin: 7 })
  })

  it('infers the spoken language from the script', () => {
    expect(inferSpeechLanguage('이거 얼마예요?', 'zh')).toBe('ko')
    expect(inferSpeechLanguage('这个多少钱？', 'zh')).toBe('target')
    expect(inferSpeechLanguage('この服いくら？', 'zh')).toBe('other')
    expect(inferSpeechLanguage('この服いくら？', 'ja')).toBe('target')
    expect(inferSpeechLanguage('How much is this?', 'en')).toBe('target')
    expect(inferSpeechLanguage('How much is this?', 'zh')).toBe('other')
    expect(inferSpeechLanguage('1234', 'zh')).toBeNull()
  })

  it('validates translations per direction', () => {
    expect(isKoreanTranslation('이거 얼마예요?')).toBe(true)
    expect(isKoreanTranslation('这个多少钱？')).toBe(false)
    expect(isKoreanTranslation('How much?')).toBe(false)
    expect(isTargetTranslation('这个多少钱？', 'zh')).toBe(true)
    expect(isTargetTranslation('이거 얼마예요?', 'zh')).toBe(false)
    expect(isTargetTranslation('これはいくらですか？', 'ja')).toBe(true)
    expect(isTargetTranslation('How much is this?', 'en')).toBe(true)
    expect(isTargetTranslation('这个多少钱？', 'en')).toBe(false)
  })

  it('checks pronunciation presence per target language', () => {
    expect(hasPronunciation(GOOD_FOREIGN, 'zh')).toBe(true)
    expect(hasPronunciation(result({ readingHangul: '아이 라이크' }), 'en')).toBe(true)
    expect(hasPronunciation(result({ readingHangul: '와타시' }), 'ja')).toBe(true)
    expect(hasPronunciation(result({}), 'zh')).toBe(false)
  })
})

describe('normalizeResult', () => {
  it('keeps a correct Korean → Chinese result', () => {
    const r = result({
      language: 'ko',
      original: '이거 얼마예요?',
      translation: '这个多少钱？',
      pinyin: 'zhège duōshǎo qián',
      pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
    })
    const n = normalizeResult(r, 'zh')
    expect(n.repair).toBeNull()
    expect(n.result.translation).toBe('这个多少钱？')
  })

  it('turns a Chinese utterance mislabelled "ko" back to foreign speech and clears the Chinese "translation"', () => {
    const n = normalizeResult(CHINESE_UTTERANCE, 'zh')
    expect(n.repair).toBe('toKorean')
    expect(n.result.language).toBe('target')
    expect(n.result.translation).toBe('')
    expect(n.result.original).toBe('这个多少钱？')
  })

  it('clears a Chinese translation even when the language label is already "target"', () => {
    const n = normalizeResult(result({ ...GOOD_FOREIGN, translation: '这个多少钱？' }), 'zh')
    expect(n.repair).toBe('toKorean')
    expect(n.result.translation).toBe('')
  })

  it('accepts foreign speech already translated to Korean', () => {
    const n = normalizeResult(GOOD_FOREIGN, 'zh')
    expect(n.repair).toBeNull()
    expect(n.result.translation).toBe('이거 얼마예요?')
  })

  it('asks for a repair when the pronunciation of the foreign sentence is missing', () => {
    const n = normalizeResult(result({ language: 'target', original: '这个多少钱？', translation: '이거 얼마예요?' }), 'zh')
    expect(n.repair).toBe('toKorean')
    expect(n.result.translation).toBe('이거 얼마예요?')
  })

  it('fixes a Korean utterance mislabelled foreign', () => {
    const n = normalizeResult(
      result({
        language: 'target',
        original: '이거 얼마예요?',
        translation: '이거 얼마예요?',
      }),
      'zh',
    )
    expect(n.result.language).toBe('ko')
    expect(n.repair).toBe('toTarget')
    expect(n.result.translation).toBe('')
  })

  it('requests a target translation when Korean speech came back in Korean', () => {
    const n = normalizeResult(result({ language: 'ko', original: '이거 얼마예요?', translation: '이거 얼마예요?' }), 'zh')
    expect(n.repair).toBe('toTarget')
    expect(n.result.translation).toBe('')
  })

  it('keeps none results empty', () => {
    const n = normalizeResult(result({ language: 'none', original: '음악' }), 'zh')
    expect(n.repair).toBeNull()
    expect(n.result.language).toBe('none')
    expect(n.result.original).toBe('')
  })
})

describe('applyRepair', () => {
  it('merges the repaired Korean translation and pronunciation', () => {
    const base = normalizeResult(CHINESE_UTTERANCE, 'zh').result
    const repaired = result({ ...GOOD_FOREIGN, translation: '이거 얼마예요?' })
    const merged = applyRepair(base, repaired, 'toKorean', 'zh')
    expect(merged.language).toBe('target')
    expect(merged.translation).toBe('이거 얼마예요?')
    expect(merged.pinyin).toBe('zhège duōshǎo qián')
  })

  it('ignores a repair answer that is still not Korean', () => {
    const base = normalizeResult(CHINESE_UTTERANCE, 'zh').result
    const repaired = result({ ...GOOD_FOREIGN, translation: '这个多少钱？' })
    const merged = applyRepair(base, repaired, 'toKorean', 'zh')
    expect(merged.translation).toBe('')
  })
})
