import { CHEAT_SHEET, cheatKeys, cheatText, STARTER_SHORTCUTS } from '@boathouse/protocol'
import { Kbd } from '../ui'

export const isMac = () => typeof window !== 'undefined' && (window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform))

/** The full shortcut list, grouped, from the one registry (protocol/shortcuts.ts): the `?` sheet and Settings > Shortcuts. */
export function ShortcutGroups() {
  const mac = isMac()
  return (
    <div className="cheat">
      {CHEAT_SHEET.map((g) => (
        <section key={g.group}>
          <h3 className="cheat-head">{g.group}</h3>
          <dl>{g.rows.filter(([k, d]) => mac || (k !== 'Ctrl Mod S' && !d.includes('(Mac only'))).map(([k, d]) => <div key={k} className="cheat-row"><dt>{k.split(' / ').map((x) => <Kbd key={x}>{cheatKeys(x, mac)}</Kbd>)}</dt><dd>{cheatText(mac ? d : d.replace(/ \(on the Mac[^)]*\)|; ⌃⌘S does too on the Mac| off the Mac/g, ''), mac)}</dd></div>)}</dl>
        </section>
      ))}
    </div>
  )
}

/** The handful worth knowing on day one (setup): a key cap and one line each. */
export function StarterShortcuts() {
  const mac = isMac()
  return (
    <dl className="cheat-starter">
      {STARTER_SHORTCUTS().map(({ keys, text }) => <div key={keys} className="cheat-row"><dt><Kbd>{cheatKeys(keys.split(' / ')[0]!, mac)}</Kbd></dt><dd>{cheatText(text, mac)}</dd></div>)}
    </dl>
  )
}
