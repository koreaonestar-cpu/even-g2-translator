import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/settings'
import { startStream } from '../src/stream'
import { GeminiError } from '../src/gemini'
import type { TranslationResult } from '../src/types'

function pcm(samples: number, amp: number): Uint8Array {
  const a = new Int16Array(samples).fill(amp)
  return new Uint8Array(a.buffer)
}

const result: TranslationResult = {
  language: 'ko',
  original: '이거 얼마예요?',
  translation: '这个多少钱？',
  pinyin: 'zhège duōshǎo qián',
  pinyinNumeric: 'zhe4ge5 duo1shao3 qian2',
  readingHangul: '',
  readingRomaji: '',
  readingIpa: '',
}

describe('startStream', () => {
  it('delivers a translated utterance with its target language', async () => {
    const got: [TranslationResult, string][] = []
    const statuses: string[] = []
    const s = { ...DEFAULT_SETTINGS, geminiKey: 'k', target: 'zh' as const }
    const stream = startStream(
      { settings: s, translate: async () => result },
      {
        onResult: (r, t) => got.push([r, t]),
        onStatus: (st) => statuses.push(st),
        onBusy: () => {},
      },
    )
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(got.length).toBe(1)
    expect(got[0][1]).toBe('zh')
    expect(got[0][0].translation).toBe('这个多少钱？')
    expect(statuses[0]).toBe('live')
  })

  it('stops after a fatal error (bad key)', async () => {
    const errors: string[] = []
    let calls = 0
    const s = { ...DEFAULT_SETTINGS, geminiKey: 'bad', target: 'zh' as const }
    const stream = startStream(
      {
        settings: s,
        translate: async () => {
          calls++
          throw new GeminiError('Gemini API 키가 올바르지 않습니다.', true)
        },
      },
      {
        onResult: () => {},
        onStatus: (st, msg) => {
          if (st === 'error') errors.push(msg ?? '')
        },
        onBusy: () => {},
      },
    )
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    stream.sendPcm(pcm(6400, 3000))
    stream.sendPcm(pcm(16000, 0))
    await new Promise((r) => setTimeout(r, 30))
    expect(calls).toBe(1)
    expect(errors.length).toBe(1)
  })

  it('reports an error right away when no key is set', () => {
    const errors: string[] = []
    const stream = startStream(
      { settings: { ...DEFAULT_SETTINGS, geminiKey: '', openaiKey: '' } },
      { onResult: () => {}, onStatus: (st, msg) => st === 'error' && errors.push(msg ?? ''), onBusy: () => {} },
    )
    expect(errors.length).toBe(1)
    stream.close()
  })
})
