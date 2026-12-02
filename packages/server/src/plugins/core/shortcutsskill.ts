import { CHEAT_SHEET, cheatText, keysText } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { grantOnce } from './guide.js'

export const SHORTCUTS_SKILL = 'keyboard-shortcuts'
const DESCRIPTION = 'The exact keyboard shortcuts of the Boathouse app, for the owner\'s platform. Load it when the owner asks what the shortcut for something is, how to do something from the keyboard, or to see the shortcuts.'

const both = (keys: string) => keys.split(' / ').map((k) => keysText(k, true)).join(' / ') + ` (Windows and Linux: ${keys.split(' / ').map((k) => keysText(k, false)).join(' / ')})`

/** The skill body, generated from the one registry the app's own shortcut sheet reads (protocol/shortcuts.ts), so it cannot drift. */
export function shortcutsBody(): string {
  const groups = CHEAT_SHEET.map((g) => `## ${g.group}\n${g.rows.map(([k, d]) => `- ${both(k)}: ${cheatText(d, true)}`).join('\n')}`).join('\n\n')
  return `# Keyboard shortcuts

Answer from this list only; never guess a key. Give the keys for the owner's computer (Mac unless you know it is Windows or Linux: there ⌘ is Ctrl, ⌥ is Alt, ⇧ is Shift, also inside the descriptions) and one line on what it does. For "show me the shortcuts", list the few that fit what they are doing, not everything.

You cannot open a screen for them: point them to Settings (⌘,) > Shortcuts, which lists all of these, or tell them to press ? with nothing typed in to open the same list as a sheet.

${groups}
`
}

/** Every boot: pin the shortcuts skill from the registry, then enable it once per Bot. */
export function migrateShortcutsSkill(ctx: Ctx): void {
  ctx.skills.ensureBuiltin(SHORTCUTS_SKILL, DESCRIPTION, shortcutsBody())
  grantOnce(ctx, SHORTCUTS_SKILL, 'shortcuts.granted')
}
