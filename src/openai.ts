// OpenAI provider (optional alternative to Gemini):
// 1) /v1/audio/transcriptions turns the utterance into text,
// 2) /v1/chat/completions returns the same JSON as the Gemini schema.

import { buildPrompt, buildRepairPrompt, parseResultJson, toWav } from './gemini'
import { applyRepair, normalizeResult } from './language'
import { EMPTY_RESULT, type EngineError, type TargetLang, type TranslationResult } from './types'

export const OPENAI_DEFAULT_MODEL = 'gpt-4o-mini'
export const OPENAI_DEFAULT_STT_MODEL = 'gpt-4o-mini-transcribe'
const API = 'https://api.openai.com/v1'
const TIMEOUT_MS = 30000

export class OpenAIError extends Error implements EngineError {
  constructor(
    message: string,
    readonly fatal: boolean,
  ) {
    super(message)
    this.name = 'OpenAIError'
  }
}

export interface OpenAICallOptions {
  apiKey: string
  model?: string
  sttModel?: string
  target: TargetLang
  fetchFn?: typeof fetch
  timeoutMs?: number
}

export function describeOpenAIError(status: number, message: string): OpenAIError {
  if (status === 401 || /Incorrect API key|invalid_api_key/i.test(message)) {
    return new OpenAIError('OpenAI API 키가 올바르지 않습니다. 설정에서 키를 확인하세요.', true)
  }
  if (status === 429 || /insufficient_quota/i.test(message)) {
    return new OpenAIError('OpenAI 사용량/잔액 한도에 걸렸습니다. 계정과 결제 상태를 확인하세요.', true)
  }
  if (status === 404) {
    return new OpenAIError(`OpenAI 모델을 찾을 수 없습니다. 설정의 모델 이름을 확인하세요. (${message})`, true)
  }
  if (status >= 500) {
    return new OpenAIError(`OpenAI 서버가 잠시 혼잡합니다 (${status}). 잠시 뒤 다시 시도합니다.`, false)
  }
  return new OpenAIError(`OpenAI 오류 ${status}: ${message}`, false)
}

async function withTimeout(fetchFn: typeof fetch, url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function readError(res: Response): Promise<string> {
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } }
  return json?.error?.message ?? res.statusText ?? ''
}

/** Audio → text via /v1/audio/transcriptions. */
export async function transcribeWav(pcm: Int16Array, opts: OpenAICallOptions): Promise<string> {
  const fetchFn = opts.fetchFn ?? fetch
  const wav = toWav(pcm)
  const copy = wav.slice()
  const form = new FormData()
  form.append('file', new Blob([copy.buffer], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', (opts.sttModel ?? '').trim() || OPENAI_DEFAULT_STT_MODEL)
  let res: Response
  try {
    res = await withTimeout(
      fetchFn,
      `${API}/audio/transcriptions`,
      { method: 'POST', headers: { Authorization: `Bearer ${opts.apiKey}` }, body: form },
      opts.timeoutMs ?? TIMEOUT_MS,
    )
  } catch {
    throw new OpenAIError('인터넷 연결을 확인하세요.', false)
  }
  if (!res.ok) throw describeOpenAIError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as { text?: string }
  return String(json.text ?? '').trim()
}

/** One chat/completions JSON call (system prompt + one user message). */
async function chatJson(
  opts: OpenAICallOptions,
  system: string,
  user: string,
): Promise<TranslationResult> {
  const fetchFn = opts.fetchFn ?? fetch
  const model = (opts.model ?? '').trim() || OPENAI_DEFAULT_MODEL
  let res: Response
  try {
    res = await withTimeout(
      fetchFn,
      `${API}/chat/completions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${opts.apiKey}` },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      },
      opts.timeoutMs ?? TIMEOUT_MS,
    )
  } catch {
    throw new OpenAIError('인터넷 연결을 확인하세요.', false)
  }
  if (!res.ok) throw describeOpenAIError(res.status, await readError(res))
  const json = (await res.json().catch(() => ({}))) as {
    choices?: { message?: { content?: string } }[]
  }
  const content = json.choices?.[0]?.message?.content ?? ''
  if (!content.trim()) return { ...EMPTY_RESULT }
  return parseResultJson(content)
}

/** Text (Korean or foreign) → the translation JSON. */
export async function translateTextOpenAI(text: string, opts: OpenAICallOptions): Promise<TranslationResult> {
  const first = normalizeResult(
    await chatJson(opts, buildPrompt(opts.target, true), `Utterance (Korean or another language):\n${text}`),
    opts.target,
  )
  if (!first.repair) return first.result
  try {
    const repaired = normalizeResult(
      await chatJson(
        opts,
        buildRepairPrompt(opts.target, first.repair, first.result.original),
        `Sentence:\n${first.result.original}`,
      ),
      opts.target,
    ).result
    return applyRepair(first.result, repaired, first.repair, opts.target)
  } catch {
    return first.result
  }
}

export async function translateUtteranceOpenAI(
  pcm: Int16Array,
  opts: OpenAICallOptions,
): Promise<TranslationResult> {
  const text = await transcribeWav(pcm, opts)
  if (!text) return { ...EMPTY_RESULT }
  return translateTextOpenAI(text, opts)
}
