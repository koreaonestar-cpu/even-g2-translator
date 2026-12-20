// Builds the text shown on the glasses lens (576×288, 27px line height):
//
//   원문: 나는 겨울이 제일 좋아
//   번역: 我最喜欢冬天。
//   발음: ▶ wǒ zuì xǐhuān dōngtiān
//
// Pure logic: width measurement is passed in, so tests use a fake one.

import { pickPronunciation } from './pronunciation'
import type { Settings } from './settings'
import type { Entry } from './transcript'
import { TARGET_LABEL } from './types'

export interface LensOptions {
  /** Pixel width available for text. */
  maxWidth: number
  /** Number of lines that fit on the lens. */
  maxLines: number
  settings: Settings
  measure: (text: string) => number
  /** Firmware glyph advance width (1/16 px); 0 means the glyph is missing. */
  advW?: (cp: number) => number
}

/** Splits one paragraph into lines no wider than maxWidth. */
export function wrap(text: string, maxWidth: number, measure: (t: string) => number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (!word) continue
    const cand = line ? `${line} ${word}` : word
    if (measure(cand) <= maxWidth) {
      line = cand
      continue
    }
    if (line) lines.push(line)
    if (measure(word) <= maxWidth) {
      line = word
      continue
    }
    // A single word wider than the lens: break it by character.
    let chunk = ''
    for (const ch of word) {
      if (measure(chunk + ch) <= maxWidth) chunk += ch
      else {
        if (chunk) lines.push(chunk)
        chunk = ch
      }
    }
    line = chunk
  }
  if (line) lines.push(line)
  return lines
}

export function placeholderText(s: Settings): string {
  return `한국어로 말하면 ${TARGET_LABEL[s.target]} 번역과 발음이 여기에 나옵니다.`
}

/**
 * Pads the top with blank lines so that a short block of text sits near the
 * vertical center of the lens instead of clinging to the top edge. Full pages
 * (maxLines lines) are left untouched.
 */
export function centerLines(lines: string[], maxLines: number): string[] {
  if (!lines.length || lines.length >= maxLines) return lines
  const pad = Math.round((maxLines - lines.length) / 2)
  return [...Array<string>(pad).fill(''), ...lines]
}

/** Returns the newest lines that fit on the lens, vertically centered, joined with newlines. */
export function buildLensBody(entry: Entry | null | undefined, opts: LensOptions): string {
  const lines: string[] = []
  const push = (label: string, text: string) => {
    const t = text.trim()
    if (!t) return
    lines.push(...wrap(label + t, opts.maxWidth, opts.measure))
  }

  if (!entry) {
    const placeholder = wrap(placeholderText(opts.settings), opts.maxWidth, opts.measure).slice(0, opts.maxLines)
    return centerLines(placeholder, opts.maxLines).join('\n')
  }

  // Korean speech (ko): Korean original → target translation → pronunciation,
  // so the wearer can show the foreign sentence to the other person.
  // Foreign speech (target/other): foreign original → Korean translation only.
  // Pronunciation belongs to the sentence we are producing for the other
  // person, so it is shown only when the user spoke Korean.
  const mine = entry.language === 'ko'
  if ((mine ? opts.settings.showMine : true) && entry.original.trim()) push('원문: ', entry.original)
  const translation = entry.translation.trim()
  // Never print the foreign sentence twice as "번역" if a translation failed.
  if (translation && (mine || translation !== entry.original.trim())) push('번역: ', translation)
  if (mine) {
    const s = entry.target === opts.settings.target ? opts.settings : { ...opts.settings, target: entry.target }
    const pron = pickPronunciation(entry, s, opts.advW)
    if (pron) push('발음: ▶ ', pron)
  }

  if (!lines.length) {
    const placeholder = wrap(placeholderText(opts.settings), opts.maxWidth, opts.measure).slice(0, opts.maxLines)
    return centerLines(placeholder, opts.maxLines).join('\n')
  }
  // When a long sentence does not fit, keep the bottom lines (pronunciation
  // and translation) and drop the top (original) first.
  return centerLines(lines.slice(-opts.maxLines), opts.maxLines).join('\n')
}
