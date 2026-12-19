// Text-only translation path (the "직접 입력해서 안경에 띄우기" box).

import { GeminiError, translateText as geminiTranslateText } from './gemini'
import { OpenAIError, translateTextOpenAI } from './openai'
import { activeKey, type Settings } from './settings'
import type { TranslationResult } from './types'

export async function translateTypedText(text: string, s: Settings): Promise<TranslationResult> {
  if (!activeKey(s)) {
    if (s.provider === 'gemini') throw new GeminiError('Gemini API 키를 입력하세요 (아래 설정).', true)
    throw new OpenAIError('OpenAI API 키를 입력하세요 (아래 설정).', true)
  }
  if (s.provider === 'gemini') {
    return geminiTranslateText(text, { apiKey: s.geminiKey, model: s.geminiModel, target: s.target })
  }
  return translateTextOpenAI(text, { apiKey: s.openaiKey, model: s.openaiModel, target: s.target })
}
