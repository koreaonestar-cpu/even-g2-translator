import { describe, expect, it } from 'vitest'
import { buildLensBody, placeholderText, wrap } from '../src/lens'
import { DEFAULT_SETTINGS, type Settings } from '../src/settings'
import type { Entry } from '../src/transcript'

const measure = (t: string) => [...t].length * 10
const advW = () => 100

function makeEntry(over: Partial<Entry> = {}): Entry {
  return {
    id: 1,
    target: 'zh',
    source: 'voice',
    time: 0,
    language: 'ko',
    original: '나는 겨울이 제일 좋아',
    translation: '我最喜欢冬天。',
    pinyin: 'wǒ zuì xǐhuān dōngtiān',
    pinyinNumeric: 'wo3 zui4 xi3huan1 dong1tian1',
    readingHangul: '',
    readingRomaji: '',
    readingIpa: '',
    ...over,
  }
}

function opts(settings: Settings, maxLines = 9, maxWidth = 560, w: (cp: number) => number = advW) {
  return { maxWidth, maxLines, settings, measure, advW: w }
}

describe('buildLensBody', () => {
  it('lays out Korean original / Chinese translation / pinyin', () => {
    const lines = buildLensBody(makeEntry(), opts(DEFAULT_SETTINGS)).split('\n')
    expect(lines).toEqual([
      '원문: 나는 겨울이 제일 좋아',
      '번역: 我最喜欢冬天。',
      '발음: ▶ wǒ zuì xǐhuān dōngtiān',
    ])
  })

  it('uses numeric pinyin when the setting says so', () => {
    const s = { ...DEFAULT_SETTINGS, pronZh: 'numbers' as const }
    expect(buildLensBody(makeEntry(), opts(s)).split('\n').pop()).toBe(
      '발음: ▶ wo3 zui4 xi3huan1 dong1tian1',
    )
  })

  it('falls back to numeric pinyin when the font lacks a tone glyph', () => {
    const s = { ...DEFAULT_SETTINGS, pronZh: 'marks' as const }
    const w = (cp: number) => (String.fromCodePoint(cp) === 'ǐ' ? 0 : 100)
    expect(buildLensBody(makeEntry(), opts(s, 9, 560, w)).split('\n').pop()).toBe(
      '발음: ▶ wo3 zui4 xi3huan1 dong1tian1',
    )
  })

  it('shows Japanese translation with Korean reading or romaji', () => {
    const e = makeEntry({
      target: 'ja',
      translation: '私は冬が一番好きです',
      pinyin: '',
      pinyinNumeric: '',
      readingHangul: '와타시와 후유가 이치방 스키데스',
      readingRomaji: 'watashi wa fuyu ga ichiban suki desu',
    })
    const hangul = { ...DEFAULT_SETTINGS, target: 'ja' as const, pronJa: 'hangul' as const }
    expect(buildLensBody(e, opts(hangul)).split('\n').pop()).toBe('발음: ▶ 와타시와 후유가 이치방 스키데스')
    const romaji = { ...hangul, pronJa: 'romaji' as const }
    expect(buildLensBody(e, opts(romaji)).split('\n').pop()).toBe('발음: ▶ watashi wa fuyu ga ichiban suki desu')
  })

  it('shows English with Korean reading, IPA, or hides it when off', () => {
    const e = makeEntry({
      target: 'en',
      translation: 'I like winter the best.',
      pinyin: '',
      pinyinNumeric: '',
      readingHangul: '아이 라이크 윈터 더 베스트',
      readingIpa: '/aɪ laɪk ˈwɪntər ðə bɛst/',
    })
    const hangul = { ...DEFAULT_SETTINGS, target: 'en' as const, pronEn: 'hangul' as const }
    expect(buildLensBody(e, opts(hangul)).split('\n').pop()).toBe('발음: ▶ 아이 라이크 윈터 더 베스트')
    const ipa = { ...hangul, pronEn: 'ipa' as const }
    expect(buildLensBody(e, opts(ipa)).split('\n').pop()).toBe('발음: ▶ /aɪ laɪk ˈwɪntər ðə bɛst/')
    const off = { ...hangul, pronEn: 'off' as const }
    expect(buildLensBody(e, opts(off))).not.toContain('발음')
  })

  it('hides the original when showMine is off', () => {
    const s = { ...DEFAULT_SETTINGS, showMine: false }
    expect(buildLensBody(makeEntry(), opts(s))).not.toContain('원문')
  })

  it('keeps at most maxLines lines, dropping the top (original) first', () => {
    const long = makeEntry({
      original: '나는 정말로 이 원단이 마음에 드는데 조금 더 싸게 해 줄 수 있어요?',
      translation: '我真的很喜欢这个面料，能便宜一点吗？',
      pinyin: 'wǒ zhēn de hěn xǐhuān zhège miànliào néng piányi yīdiǎn ma',
    })
    const body = buildLensBody(long, opts(DEFAULT_SETTINGS, 9, 120))
    expect(body.split('\n').length).toBe(9)
    expect(body).toContain('발음: ▶')
    expect(body).not.toContain('원문:')
  })

  it('shows a placeholder when there is no entry yet', () => {
    expect(buildLensBody(null, opts(DEFAULT_SETTINGS))).toContain('중국어 번역과 발음')
    expect(placeholderText({ ...DEFAULT_SETTINGS, target: 'ja' })).toContain('일본어')
  })
})

describe('wrap', () => {
  it('breaks long words by character', () => {
    expect(wrap('abcdefghij', 30, measure)).toEqual(['abc', 'def', 'ghi', 'j'])
  })
  it('breaks at spaces first', () => {
    expect(wrap('aa bb cc', 50, measure)).toEqual(['aa bb', 'cc'])
  })
})
