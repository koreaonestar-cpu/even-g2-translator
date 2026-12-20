import { describe, expect, it } from 'vitest'
import { activeKey, DEFAULT_SETTINGS, parseSettings, pronFor, withPron } from '../src/settings'

describe('settings', () => {
  it('defaults to Chinese with tone marks, glasses mic, Gemini', () => {
    const s = parseSettings(null)
    expect(s.target).toBe('zh')
    expect(s.pronZh).toBe('marks')
    expect(s.provider).toBe('gemini')
    expect(s.micSource).toBe('glasses')
    expect(s.showMine).toBe(true)
    expect(s.geminiModel).toBe('gemini-2.5-flash')
  })

  it('keeps valid stored values', () => {
    const s = parseSettings(
      JSON.stringify({ target: 'ja', pronJa: 'romaji', provider: 'openai', openaiKey: ' sk-1 ', speechRate: 1.2 }),
    )
    expect(s.target).toBe('ja')
    expect(s.pronJa).toBe('romaji')
    expect(s.provider).toBe('openai')
    expect(s.openaiKey).toBe('sk-1')
    expect(s.speechRate).toBe(1.2)
  })

  it('repairs invalid values', () => {
    const s = parseSettings(
      JSON.stringify({ target: 'fr', pronZh: 'x', pronEn: 'y', micSource: 'x', speechRate: 9 }),
    )
    expect(s.target).toBe('zh')
    expect(s.pronZh).toBe('marks')
    expect(s.pronEn).toBe('hangul')
    expect(s.micSource).toBe('glasses')
    expect(s.speechRate).toBe(DEFAULT_SETTINGS.speechRate)
  })

  it('falls back to defaults on broken JSON', () => {
    expect(parseSettings('{oops').target).toBe('zh')
  })

  it('picks the key for the active provider', () => {
    expect(activeKey({ ...DEFAULT_SETTINGS, geminiKey: 'g', openaiKey: 'o' })).toBe('g')
    expect(activeKey({ ...DEFAULT_SETTINGS, provider: 'openai', geminiKey: 'g', openaiKey: 'o' })).toBe('o')
  })

  it('defaults OpenAI realtime streaming to ON with gpt-realtime-2.1-mini', () => {
    const s = parseSettings(null)
    expect(s.openaiRealtime).toBe(true)
    expect(s.openaiRealtimeModel).toBe('gpt-realtime-2.1-mini')
  })

  it('keeps a stored realtime toggle off and repairs an empty realtime model', () => {
    const off = parseSettings(
      JSON.stringify({ provider: 'openai', openaiKey: 'sk-1', openaiRealtime: false, openaiRealtimeModel: '  ' }),
    )
    expect(off.openaiRealtime).toBe(false)
    expect(off.openaiRealtimeModel).toBe('gpt-realtime-2.1-mini')
    const custom = parseSettings(JSON.stringify({ openaiRealtimeModel: ' gpt-realtime-2.1 ' }))
    expect(custom.openaiRealtime).toBe(true)
    expect(custom.openaiRealtimeModel).toBe('gpt-realtime-2.1')
    // Settings saved by v0.1.3 (no realtime fields) switch realtime on by default.
    const old = parseSettings(JSON.stringify({ provider: 'openai', openaiKey: 'sk-1', openaiModel: 'gpt-4o-mini' }))
    expect(old.openaiRealtime).toBe(true)
    expect(old.openaiRealtimeModel).toBe('gpt-realtime-2.1-mini')
  })

  it('reads and writes pronunciation settings per target', () => {
    const en = withPron({ ...DEFAULT_SETTINGS, target: 'en' }, 'off')
    expect(en.pronEn).toBe('off')
    expect(pronFor(en)).toBe('off')
    const ja = withPron({ ...DEFAULT_SETTINGS, target: 'ja' }, 'romaji')
    expect(ja.pronJa).toBe('romaji')
    const zh = withPron({ ...DEFAULT_SETTINGS, target: 'zh' }, 'numbers')
    expect(zh.pronZh).toBe('numbers')
    // With-target override
    expect(pronFor({ ...DEFAULT_SETTINGS, pronJa: 'romaji' }, 'ja')).toBe('romaji')
  })
})
