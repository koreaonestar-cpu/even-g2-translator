import { describe, expect, it } from 'vitest'
import { missingGlyphs, PINYIN_TONE_CHARS, toneMarksToNumbers } from '../src/pinyin'

describe('toneMarksToNumbers', () => {
  it('converts a sentence with tone marks', () => {
    expect(toneMarksToNumbers('wǒ xiǎng kàn zhège')).toBe('wo3 xiang3 kan4 zhe4ge')
    expect(toneMarksToNumbers('nǐ hǎo')).toBe('ni3 hao3')
    expect(toneMarksToNumbers('xièxie')).toBe('xie4xie')
    expect(toneMarksToNumbers('lǜ chá')).toBe('lv4 cha2')
  })

  it('leaves plain pinyin and punctuation alone', () => {
    expect(toneMarksToNumbers('ma, de!')).toBe('ma, de!')
    expect(toneMarksToNumbers('hǎo，xièxie。')).toBe('hao3，xie4xie。')
  })
})

describe('missingGlyphs', () => {
  const advW = (cp: number) => (String.fromCodePoint(cp) === 'Ǎ' ? 0 : 100)

  it('reports characters with zero advance width', () => {
    expect(missingGlyphs('wǒ Ǎ', advW)).toEqual(['Ǎ'])
    expect(missingGlyphs('wǒ xiǎng', advW)).toEqual([])
  })

  it('counts every tone-marked lowercase vowel as present (checked with pretext)', () => {
    expect(missingGlyphs(PINYIN_TONE_CHARS.slice(0, 24), () => 96)).toEqual([])
  })
})
