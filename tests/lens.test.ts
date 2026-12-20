import { describe, expect, it } from 'vitest'
import { buildLensBody, placeholderText, wrap } from '../src/lens'
import { BODY_TOP, LINE_H, LENS_H, STATUS_H, bodyGeometry } from '../src/glasses'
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

const content = (body: string) => body.split('\n').filter((l) => l !== '')

describe('buildLensBody', () => {
  it('lays out Korean original / Chinese translation / pinyin', () => {
    const lines = buildLensBody(makeEntry(), opts(DEFAULT_SETTINGS)).split('\n')
    expect(content(lines.join('\n'))).toEqual([
      '원문: 나는 겨울이 제일 좋아',
      '번역: 我最喜欢冬天。',
      '발음: ▶ wǒ zuì xǐhuān dōngtiān',
    ])
  })

  it('does not rely on leading blank lines (G2 firmware trims them)', () => {
    const lines = buildLensBody(makeEntry(), opts(DEFAULT_SETTINGS)).split('\n')
    expect(lines[0]).toBe('원문: 나는 겨울이 제일 좋아')
    expect(lines).toHaveLength(3)
  })

  it('moves the body container itself down so short text sits near the lens middle', () => {
    const g = bodyGeometry()
    // Body container y is lowered well below the 34px status bar (84–100 band).
    expect(BODY_TOP).toBeGreaterThanOrEqual(84)
    expect(BODY_TOP).toBeLessThanOrEqual(100)
    expect(g.y).toBe(BODY_TOP)
    expect(g.y).toBeGreaterThan(STATUS_H + LINE_H)
    expect(g.height).toBeGreaterThanOrEqual(180)
    expect(g.height).toBeLessThanOrEqual(200)
    expect(g.maxLines).toBe(7)
    // First line starts at y + 4 padding: a typical 3-line result is centred
    // around the vertical middle of the 288px lens (within one line height).
    const firstTop = g.y + 4
    for (const lineCount of [2, 3, 4]) {
      const blockCenter = firstTop + (lineCount * LINE_H) / 2
      expect(Math.abs(blockCenter - LENS_H / 2)).toBeLessThanOrEqual(LINE_H)
    }
    // 7 lines still fit inside the lens.
    expect(firstTop + g.maxLines * LINE_H).toBeLessThanOrEqual(LENS_H)
  })

  it('does not pad the placeholder with blank lines either', () => {
    const lines = buildLensBody(null, opts(DEFAULT_SETTINGS)).split('\n')
    expect(lines[0]).not.toBe('')
    expect(lines.join(' ')).toContain('중국어 번역과 발음')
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

  it('shows only foreign original + Korean translation (no pronunciation) when the other person speaks Chinese', () => {
    const e = makeEntry({
      language: 'target',
      original: '这个多少钱？',
      translation: '이거 얼마예요?',
      pinyin: 'zhège duōshǎo qián',
      pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
    })
    const body = buildLensBody(e, opts(DEFAULT_SETTINGS))
    expect(content(body)).toEqual(['원문: 这个多少钱？', '번역: 이거 얼마예요?'])
    expect(body.split('\n')[0]).toBe('원문: 这个多少钱？')
    expect(body).not.toContain('발음')
    expect(body).not.toContain('zhège')
  })

  it('hides pronunciation for foreign Japanese and English speech too', () => {
    const ja = makeEntry({
      target: 'ja',
      language: 'target',
      original: 'これはいくらですか？',
      translation: '이거 얼마예요?',
      pinyin: '',
      pinyinNumeric: '',
      readingHangul: '고레와 이쿠라데스카',
      readingRomaji: 'kore wa ikura desu ka',
    })
    expect(content(buildLensBody(ja, opts({ ...DEFAULT_SETTINGS, target: 'ja' })))).toEqual([
      '원문: これはいくらですか？',
      '번역: 이거 얼마예요?',
    ])
    const en = makeEntry({
      target: 'en',
      language: 'other',
      original: 'How much is this?',
      translation: '이거 얼마예요?',
      pinyin: '',
      pinyinNumeric: '',
      readingHangul: '하우 머치 이즈 디스',
      readingIpa: '/haʊ mʌtʃ ɪz ðɪs/',
    })
    const enBody = buildLensBody(en, opts({ ...DEFAULT_SETTINGS, target: 'en' }))
    expect(content(enBody)).toEqual(['원문: How much is this?', '번역: 이거 얼마예요?'])
    expect(enBody).not.toContain('발음')
  })

  it('still shows the foreign original when showMine (Korean original) is off', () => {
    const s = { ...DEFAULT_SETTINGS, showMine: false }
    const e = makeEntry({
      language: 'target',
      original: '这个多少钱？',
      translation: '이거 얼마예요?',
    })
    expect(content(buildLensBody(e, opts(s)))).toEqual(['원문: 这个多少钱？', '번역: 이거 얼마예요?'])
  })

  it('never prints the foreign sentence twice as the translation', () => {
    const e = makeEntry({
      language: 'target',
      original: '这个多少钱？',
      translation: '这个多少钱？',
      pinyin: '',
      pinyinNumeric: '',
    })
    expect(content(buildLensBody(e, opts(DEFAULT_SETTINGS)))).toEqual(['원문: 这个多少钱？'])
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
