/** What a form, an export or a script writes for "no value". */
const NOTHING = /^(?:null|undefined|none|n\/a|true|false)$/i
/** Signs that code and prose put side by side ("({})", "});", "<!--"). */
const COMMON_SIGNS = /[()[\]{}<>'"`;,.=]/
/**
 * Whether hiding `v` leaves ordinary text alone. Every value, and every encoded form of it, must pass before anything looks for it.
 * The limit is 3 characters: a card's security code is the shortest real secret there is, and one or two ("a", "ok", "{}", "[]") are in every text. Those of 3 to 5 are matched as whole tokens only (resolve.ts).
 * Longer ones fail too when they say "no value", or are only spaces or signs that text is full of ("===", an indent, a masked "********"). A password of signs alone ("!@#$%") passes with 4 characters and 3 different ones, below 6 characters only without a common sign.
 */
export function canHide(v: string): boolean {
  const s = v.trim()
  if (s.length < 3 || NOTHING.test(s)) return false
  return /[\p{L}\p{N}]/u.test(s) || (s.length >= 4 && new Set(s).size >= 3 && (s.length >= 6 || !COMMON_SIGNS.test(s)))
}
