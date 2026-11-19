/** Worker text is untrusted: bidi controls and zero-width characters can reorder or hide what the owner reads (a command that looks harmless, a file name with a flipped extension). They are shown as visible `‹U+XXXX›` marks, never drawn. ZWJ (emoji joins) stays. */
// eslint-disable-next-line no-misleading-character-class -- the class is the list of characters to expose
const DANGEROUS = /[؜​‌‎‏‪-‮⁠-⁤⁦-⁩﻿]/g
export const visible = (s: string): string => s.replace(DANGEROUS, (c) => `‹U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}›`)

/** One display cap for a very long block, with a visible note (a 300 KB message must not become one 300 KB DOM node). */
export function capped(s: string, max = 20_000): string {
  return s.length <= max ? s : `${s.slice(0, max)}\n\n[${(s.length - max).toLocaleString('en-US')} more characters not shown]`
}
