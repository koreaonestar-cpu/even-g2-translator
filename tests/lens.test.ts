import { describe, expect, it } from 'vitest'
import { buildLensBody, centerLines, placeholderText, wrap } from '../src/lens'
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

  it('centers short text vertically instead of pinning it to the top', () => {
    const lines = buildLensBody(makeEntry(), opts(DEFAULT_SETTINGS)).split('\n')
    // 3 content lines in a 9-line lens sit on rows 3-5 (3 blank lines above,
    // rows 6-8 left empty below) — the visual middle of the lens.
    expect(lines).toEqual([
      '',
      '',
      '',
      '원문: 나는 겨울이 제일 좋아',
      '번역: 我最喜欢冬天。',
      '발음: ▶ wǒ zuì xǐhuān dōngtiān',
    ])
    const first = lines.findIndex((l) => l !== '')
    const last = lines.length - 1
    expect(first).toBe(3)
    expect(last).toBe(5)
    expect(first).toBe(9 - 1 - last) // same room above and below
  })

  it('centerLines pads the top to reach the middle and leaves full pages alone', () => {
    expect(centerLines(['a'], 9)).toEqual(['', '', '', '', 'a'])
    expect(centerLines(['a', 'b'], 9)).toEqual(['', '', '', '', 'a', 'b'])
    expect(centerLines(['a', 'b', 'c'], 9)).toEqual(['', '', '', 'a', 'b', 'c'])
    const full = ['1', '2', '3', '4', '5', '6', '7', '8', '9']
    expect(centerLines(full, 9)).toEqual(full)
  })

  it('centers the placeholder too', () => {
    const lines = buildLensBody(null, opts(DEFAULT_SETTINGS)).split('\n')
    expect(lines[0]).toBe('')
    expect(lines.filter(Boolean).join(' ')).toContain('중국어 번역과 발음')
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
    const lines = body.split('\n')
    expect(content(body)).toEqual(['원문: 这个多少钱？', '번역: 이거 얼마예요?'])
    // 2 content lines are centered in the 9-line lens (4 blank lines above).
    expect(lines.findIndex((l) => l !== '')).toBe(4)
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
