import { app, safeStorage } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'fs'
import { join } from 'path'

/** Tiny JSON file store in the user data folder (atomic writes). */
export class JsonStore<T extends object> {
  private file: string
  data: T

  constructor(name: string, defaults: T) {
    const dir = app.getPath('userData')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    this.file = join(dir, name)
    let loaded: Partial<T> = {}
    try {
      if (existsSync(this.file)) loaded = JSON.parse(readFileSync(this.file, 'utf8'))
    } catch {
      loaded = {}
    }
    this.data = deepMerge(defaults, loaded)
  }

  save(): void {
    try {
      const tmp = this.file + '.tmp'
      writeFileSync(tmp, JSON.stringify(this.data, null, 2))
      renameSync(tmp, this.file)
    } catch (e) {
      console.error('[store] save failed', e)
    }
  }
}

function deepMerge<T>(base: T, over: any): T {
  if (Array.isArray(base)) return (Array.isArray(over) ? over : base) as T
  if (base && typeof base === 'object') {
    const out: any = { ...base }
    if (over && typeof over === 'object') {
      for (const k of Object.keys(over)) {
        out[k] = k in (base as any) ? deepMerge((base as any)[k], over[k]) : over[k]
      }
    }
    return out
  }
  return (over === undefined ? base : over) as T
}

/** Encrypted secret storage (Windows DPAPI / macOS Keychain via safeStorage). */
export class SecretStore {
  private file: string
  constructor(name: string) {
    this.file = join(app.getPath('userData'), name)
  }
  read<T>(): T | null {
    try {
      if (!existsSync(this.file)) return null
      const buf = readFileSync(this.file)
      const txt = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8')
      return JSON.parse(txt)
    } catch {
      return null
    }
  }
  write(value: unknown): void {
    const txt = JSON.stringify(value)
    const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(txt) : Buffer.from(txt, 'utf8')
    writeFileSync(this.file, buf)
  }
  clear(): void {
    try {
      writeFileSync(this.file, '')
    } catch {
      /* ignore */
    }
  }
}
