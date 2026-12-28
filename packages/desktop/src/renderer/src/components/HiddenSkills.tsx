import { useEffect, useState } from 'react'
import { api } from '../api'
import { codeApi } from '../plugins/claude-code/api'
import { Button, Combobox } from '../ui'
import { t } from '../../../shared/i18n'

const NONE = 'Hide a skill…'

/** Settings > Connections > Skills > Hidden skills: names kept out of the `$` and `/` menus and away from the agents (Claude Code, Codex and Bots). The picker lists the skills Tabs knows: the Bots' and the owner's Claude Code and Codex ones. */
export function HiddenSkills({ hidden, save }: { hidden: string[]; save(next: string[]): void }) {
  const [known, setKnown] = useState<string[]>([])
  useEffect(() => {
    let dead = false
    void Promise.all([api.skills().catch(() => []), codeApi.commands().catch(() => ({ commands: [] })), codeApi.commands(undefined, 'codex').catch(() => ({ commands: [] }))]).then(([bots, cc, cx]) => {
      if (!dead) setKnown([...new Set([...bots.map((k) => k.name), ...[...cc.commands, ...cx.commands].filter((c) => c.source === 'skill').map((c) => c.name)])].sort())
    })
    return () => { dead = true }
  }, [])
  return (
    <div className="hidden-skills">
      <Combobox label={t('Hide a skill')} value={NONE} options={[NONE, ...known.filter((n) => !hidden.includes(n))]} onChange={(v) => { if (v !== NONE) save([...hidden, v]) }} />
      {hidden.length > 0 && (
        <ul className="ct-att" aria-label={t('Hidden skills')}>
          {hidden.map((n) => (
            <li key={n} className="ct-att-chip"><span className="truncate">{n}</span><Button size="sm" variant="ghost" icon="x" aria-label={`Show ${n} again`} onClick={() => save(hidden.filter((x) => x !== n))} /></li>
          ))}
        </ul>
      )}
    </div>
  )
}
