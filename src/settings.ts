import type { MicSource, PronEn, PronJa, PronZh, Provider, TargetLang } from './types'
import { GEMINI_DEFAULT_MODEL } from './gemini'
import { OPENAI_DEFAULT_MODEL, OPENAI_DEFAULT_STT_MODEL } from './openai'
import { OPENAI_DEFAULT_REALTIME_MODEL } from './openaiRealtime'

export interface Settings {
  /** Which translation service to use. */
  provider: Provider
  /** Target language: Chinese (default), Japanese, or English. */
  target: TargetLang
  /** Google AI Studio key (Gemini). */
  geminiKey: string
  geminiModel: string
  /** OpenAI key (optional alternative). */
  openaiKey: string
  openaiModel: string
  openaiSttModel: string
  /** OpenAI: stream mic audio over Realtime WebSocket (default ON). */
  openaiRealtime: boolean
  /** Realtime model used when openaiRealtime is ON. */
  openaiRealtimeModel: string
  micSource: MicSource
  /** Show the spoken original on the lens too. */
  showMine: boolean
  pronZh: PronZh
  pronJa: PronJa
  pronEn: PronEn
  /** Read the translation aloud on the phone speaker. */
  autoSpeak: boolean
  speechRate: number
}

export const SETTINGS_KEY = 'g2-translator.settings.v1'

export const DEFAULT_SETTINGS: Settings = {
  provider: 'gemini',
  target: 'zh',
  geminiKey: '',
  geminiModel: GEMINI_DEFAULT_MODEL,
  openaiKey: '',
  openaiModel: OPENAI_DEFAULT_MODEL,
  openaiSttModel: OPENAI_DEFAULT_STT_MODEL,
  openaiRealtime: true,
  openaiRealtimeModel: OPENAI_DEFAULT_REALTIME_MODEL,
  micSource: 'glasses',
  showMine: true,
  pronZh: 'marks',
  pronJa: 'hangul',
  pronEn: 'hangul',
  autoSpeak: false,
  speechRate: 0.95,
}

const TARGETS: TargetLang[] = ['zh', 'ja', 'en']
const MICS: MicSource[] = ['glasses', 'phone', 'browser']

export function parseSettings(raw: string | null | undefined): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS }
  try {
    const obj = JSON.parse(raw) as Partial<Settings>
    const s: Settings = { ...DEFAULT_SETTINGS, ...obj }
    if (s.provider !== 'gemini' && s.provider !== 'openai') s.provider = 'gemini'
    if (!TARGETS.includes(s.target)) s.target = 'zh'
    if (!MICS.includes(s.micSource)) s.micSource = 'glasses'
    if (s.pronZh !== 'marks' && s.pronZh !== 'numbers') s.pronZh = 'marks'
    if (s.pronJa !== 'hangul' && s.pronJa !== 'romaji') s.pronJa = 'hangul'
    if (s.pronEn !== 'hangul' && s.pronEn !== 'ipa' && s.pronEn !== 'off') s.pronEn = 'hangul'
    s.geminiKey = typeof s.geminiKey === 'string' ? s.geminiKey.trim() : ''
    s.openaiKey = typeof s.openaiKey === 'string' ? s.openaiKey.trim() : ''
    if (typeof s.geminiModel !== 'string' || !s.geminiModel.trim()) s.geminiModel = GEMINI_DEFAULT_MODEL
    if (typeof s.openaiModel !== 'string' || !s.openaiModel.trim()) s.openaiModel = OPENAI_DEFAULT_MODEL
    if (typeof s.openaiSttModel !== 'string' || !s.openaiSttModel.trim()) s.openaiSttModel = OPENAI_DEFAULT_STT_MODEL
    s.openaiRealtime = s.openaiRealtime !== false
    if (typeof s.openaiRealtimeModel !== 'string' || !s.openaiRealtimeModel.trim()) {
      s.openaiRealtimeModel = OPENAI_DEFAULT_REALTIME_MODEL
    } else {
      s.openaiRealtimeModel = s.openaiRealtimeModel.trim()
    }
    s.showMine = !!s.showMine
    s.autoSpeak = !!s.autoSpeak
    if (typeof s.speechRate !== 'number' || !(s.speechRate >= 0.5 && s.speechRate <= 1.5)) {
      s.speechRate = DEFAULT_SETTINGS.speechRate
    }
    return s
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

/** Key for the selected provider. */
export function activeKey(s: Settings): string {
  return s.provider === 'gemini' ? s.geminiKey : s.openaiKey
}

/** The pronunciation setting that belongs to a target language. */
export function pronFor(s: Settings, target: TargetLang = s.target): PronZh | PronJa | PronEn {
  return target === 'zh' ? s.pronZh : target === 'ja' ? s.pronJa : s.pronEn
}

export function withPron(s: Settings, value: string): Settings {
  if (s.target === 'zh') return { ...s, pronZh: value === 'numbers' ? 'numbers' : 'marks' }
  if (s.target === 'ja') return { ...s, pronJa: value === 'romaji' ? 'romaji' : 'hangul' }
  return { ...s, pronEn: value === 'ipa' ? 'ipa' : value === 'off' ? 'off' : 'hangul' }
}
