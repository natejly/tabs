import { AUTO_REVIEW_LIMITS } from '@boathouse/protocol'

/** Error message if the rule list cannot accept `text` as a new rule, else null. */
export function validateNewRule(list: string[], text: string): string | null {
  const t = text.trim()
  if (!t) return 'Rule cannot be empty'
  if (t.length > AUTO_REVIEW_LIMITS.maxChars) return `Rule is too long (max ${AUTO_REVIEW_LIMITS.maxChars} characters)`
  if (list.length >= AUTO_REVIEW_LIMITS.maxRules) return `At most ${AUTO_REVIEW_LIMITS.maxRules} rules`
  if (list.includes(t)) return 'Rule already exists'
  return null
}

/** Whole-list check (used before saving). */
export function validateRules(list: string[]): string | null {
  if (list.length > AUTO_REVIEW_LIMITS.maxRules) return `At most ${AUTO_REVIEW_LIMITS.maxRules} rules`
  if (list.some((r) => r.length > AUTO_REVIEW_LIMITS.maxChars)) return `Rules are limited to ${AUTO_REVIEW_LIMITS.maxChars} characters`
  return null
}
