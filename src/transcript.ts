import type { TargetLang, TranslationResult } from './types'

export interface Entry extends TranslationResult {
  id: number
  target: TargetLang
  source: 'voice' | 'text'
  time: number
}

const MAX_ENTRIES = 200

export class Transcript {
  private list: Entry[] = []
  private nextId = 1

  add(r: TranslationResult, target: TargetLang, source: 'voice' | 'text', time = Date.now()): Entry {
    const e: Entry = { ...r, id: this.nextId++, target, source, time }
    this.list.push(e)
    if (this.list.length > MAX_ENTRIES) this.list.splice(0, this.list.length - MAX_ENTRIES)
    return e
  }

  view(): Entry[] {
    return this.list
  }

  latest(): Entry | undefined {
    return this.list[this.list.length - 1]
  }

  clear(): void {
    this.list = []
  }
}
