import { redactSecrets } from '@boathouse/protocol/redact'
import type { Ctx } from '../../ctx.js'

/** Luhn-valid 13-19 digit runs (spaces or dashes allowed): card numbers. */
function cardLike(text: string): boolean {
  for (const m of text.matchAll(/\b(?:\d[ -]?){12,18}\d\b/g)) {
    const d = m[0].replace(/\D/g, '')
    if (d.length < 13 || d.length > 19 || /^(\d)\1+$/.test(d)) continue
    let sum = 0
    for (let i = 0; i < d.length; i++) {
      let n = Number(d[d.length - 1 - i])
      if (i % 2) { n *= 2; if (n > 9) n -= 9 }
      sum += n
    }
    if (sum % 10 === 0) return true
  }
  return false
}

export const SECRET_REFUSAL = 'Not stored: this looks like a secret (an API key, token, password, private key or card number). Memory is quoted into prompts and exports; keep secrets in the vault and note only where they live.'

/** A memory line rides in system prompts (every Bot's, for owner scope), exports and the search index: secret shapes, known secret values, vault values and card numbers are refused. */
export function refuseSecret(ctx: Ctx, text: string): void {
  const vaulted = ctx.vault?.scrubAll?.(text)
  if (redactSecrets(text) !== text || (vaulted !== undefined && vaulted !== text) || cardLike(text) || /\b(?:password|passwd|pwd)\s*[:=]\s*\S{4,}/i.test(text)) throw new Error(SECRET_REFUSAL)
}
