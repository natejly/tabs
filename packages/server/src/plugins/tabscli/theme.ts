import fs from 'node:fs'
import path from 'node:path'

export interface EnvTheme { name: string; vars: Record<string, string>; setAt: number }

const KEY = /^--[a-z0-9][a-z0-9-]{0,63}$/i
// A value is a colour, size, font or shadow: no statement breaks, no url() or @import, no script hooks.
const VAL = /^[^;{}<>\\\n\r]{1,200}$/
const BAD = /url\s*\(|@import|expression\s*\(|javascript:/i

/** The vars that are safe to publish as CSS custom properties, or an error naming the first bad one. */
export function checkVars(input: unknown): { ok: true; vars: Record<string, string> } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'vars must be an object of CSS custom properties' }
  const vars: Record<string, string> = {}
  for (const [k, v] of Object.entries(input)) {
    if (!KEY.test(k)) return { ok: false, error: `"${k}" is not a CSS custom property name (--like-this)` }
    if (typeof v !== 'string' || !VAL.test(v) || BAD.test(v)) return { ok: false, error: `The value of ${k} is not allowed` }
    vars[k] = v.trim()
  }
  if (!Object.keys(vars).length) return { ok: false, error: 'No variables given' }
  if (Object.keys(vars).length > 200) return { ok: false, error: 'At most 200 variables' }
  return { ok: true, vars }
}

const file = (root: string) => path.join(root, 'environment-theme.json')
export function readTheme(root: string): EnvTheme | null {
  try { const t = JSON.parse(fs.readFileSync(file(root), 'utf8')) as EnvTheme; const c = checkVars(t.vars); return c.ok ? { name: String(t.name ?? 'Custom').slice(0, 60), vars: c.vars, setAt: Number(t.setAt) || 0 } : null } catch { return null }
}
export function writeTheme(root: string, name: string, vars: Record<string, string>, now = Date.now()): EnvTheme {
  const t: EnvTheme = { name: name.trim().slice(0, 60) || 'Custom', vars, setAt: now }
  fs.writeFileSync(file(root), JSON.stringify(t, null, 2), { mode: 0o600 })
  return t
}
export const clearTheme = (root: string): boolean => { try { fs.rmSync(file(root)); return true } catch { return false } }
