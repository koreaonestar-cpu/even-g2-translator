// Pinyin helpers: converting tone-marked pinyin to numeric pinyin and checking
// whether the G2 firmware font has every glyph we are about to draw.

const TONE_MAP: Record<string, [base: string, tone: number]> = {
  ā: ['a', 1],
  á: ['a', 2],
  ǎ: ['a', 3],
  à: ['a', 4],
  ē: ['e', 1],
  é: ['e', 2],
  ě: ['e', 3],
  è: ['e', 4],
  ī: ['i', 1],
  í: ['i', 2],
  ǐ: ['i', 3],
  ì: ['i', 4],
  ō: ['o', 1],
  ó: ['o', 2],
  ǒ: ['o', 3],
  ò: ['o', 4],
  ū: ['u', 1],
  ú: ['u', 2],
  ǔ: ['u', 3],
  ù: ['u', 4],
  ǖ: ['v', 1],
  ǘ: ['v', 2],
  ǚ: ['v', 3],
  ǜ: ['v', 4],
  ü: ['v', 0],
  Ā: ['a', 1],
  Á: ['a', 2],
  Ǎ: ['a', 3],
  À: ['a', 4],
  Ē: ['e', 1],
  É: ['e', 2],
  Ě: ['e', 3],
  È: ['e', 4],
  Ī: ['i', 1],
  Í: ['i', 2],
  Ǐ: ['i', 3],
  Ì: ['i', 4],
  Ō: ['o', 1],
  Ó: ['o', 2],
  Ǒ: ['o', 3],
  Ò: ['o', 4],
  Ū: ['u', 1],
  Ú: ['u', 2],
  Ǔ: ['u', 3],
  Ù: ['u', 4],
  Ǖ: ['v', 1],
  Ǘ: ['v', 2],
  Ǚ: ['v', 3],
  Ǜ: ['v', 4],
  Ü: ['v', 0],
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u', 'v'])
const TONE_RE = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛÜ]/

function isVowel(ch: string | undefined): boolean {
  return !!ch && VOWELS.has(ch.toLowerCase())
}

/**
 * Converts one whitespace/punctuation separated token from tone marks to
 * numbers: "xiǎng" → "xiang3", "zhège" → "zhe4ge", "lǜ" → "lv4".
 * This is only the local fallback; the model normally supplies pinyin_numeric.
 */
function convertToken(token: string): string {
  if (!token || !TONE_RE.test(token)) return token
  let out = ''
  let i = 0
  while (i < token.length) {
    const m = TONE_MAP[token[i]]
    if (!m) {
      out += token[i]
      i++
      continue
    }
    const [base, tone] = m
    out += base
    // The digit goes at the end of the syllable: consume a plain-vowel
    // diphthong tail (hǎo → hao3) and a coda (n, ng, r), but stop before a
    // consonant that starts the next syllable (zhège → zhe4ge).
    let j = i + 1
    while (isVowel(token[j]) && !(token[j] in TONE_MAP)) j++
    const rest = token.slice(j).toLowerCase()
    if (rest.startsWith('ng') && !isVowel(token[j + 2])) j += 2
    else if (rest.startsWith('n') && !isVowel(token[j + 1])) j += 1
    else if (rest.startsWith('r') && !/[a-z]/i.test(token[j + 1] ?? '')) j += 1
    out += token.slice(i + 1, j)
    if (tone > 0) out += String(tone)
    i = j
  }
  return out
}

/** "wǒ xiǎng kàn zhège" → "wo3 xiang3 kan4 zhe4ge" */
export function toneMarksToNumbers(pinyin: string): string {
  return pinyin
    .split(/(\s+|[，。！？、,.!?;:；：])/)
    .map((part) => (/^\s+$/.test(part) || /^[，。！？、,.!?;:；：]$/.test(part) ? part : convertToken(part)))
    .join('')
}

/** Characters the glasses font cannot draw (advance width 0). */
export function missingGlyphs(text: string, advW: (cp: number) => number): string[] {
  const out: string[] = []
  for (const ch of text) {
    if (ch === '\n' || ch === '\r' || ch === ' ') continue
    const cp = ch.codePointAt(0)
    if (cp === undefined) continue
    if (advW(cp) === 0) out.push(ch)
  }
  return out
}

export const PINYIN_TONE_CHARS =
  'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜüĀÁǍÀĒÉĚÈĪÍǏÌŌÓǑÒŪÚǓÙǕǗǙǛÜ'
