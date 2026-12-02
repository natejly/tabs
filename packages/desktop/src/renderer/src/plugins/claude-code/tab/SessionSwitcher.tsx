import { useEffect, useState } from 'react'
import type { CodeSession } from '@boathouse/protocol'
import { formatRelative } from '../../../lib/format'
import { itemFor, replaceItem, type StageItem } from '../../../lib/stage'
import { Button, MenuTrigger, type MenuEntry } from '../../../ui'
import { codeApi } from '../api'
import { at, stateLabel } from '../sessions/model'

const LABEL = 'Sessions'

/** The header's chevron beside the name: a press (or ArrowDown) opens the Bot's recent sessions (newest first) under it; picking one swaps the thread shown in this tab, New session goes back to the start composer in the same tab. */
export function SessionSwitcher({ tab }: { tab: StageItem }) {
  const [list, setList] = useState<CodeSession[]>([])
  useEffect(() => {
    let live = true
    const load = () => void codeApi.sessions().then((l) => { if (live) setList(l) }).catch(() => undefined)
    load(); const t = setInterval(load, 8000)
    return () => { live = false; clearInterval(t) }
  }, [])
  const now = Date.now()
  const items: MenuEntry[] = [
    ...[...list].filter((s) => !s.settledAt || s.id === tab.ref).sort((a, b) => at(b) - at(a)).slice(0, 12).map((s): MenuEntry => ({
      label: s.title, icon: 'code', desc: `${stateLabel(s)} · ${formatRelative(at(s), now)}`, checked: s.id === tab.ref,
      onSelect: () => { if (s.id !== tab.ref) replaceItem(tab.id, itemFor({ type: 'code', id: s.id, title: s.title }, tab.botId)) },
    })),
    ...(list.length ? ['sep' as const] : []),
    { label: 'New session', icon: 'plus', onSelect: () => replaceItem(tab.id, { kind: 'pane', ref: 'Sessions', botId: tab.botId, title: 'Coding' }) },
  ]
  return (
    <MenuTrigger label={LABEL} items={items} side="bottom" align="start">
      {(p) => <Button {...p} size="sm" variant="ghost" icon="chevronDown" className="ct-switch" data-testid="ct-switcher" aria-label="Switch session" tip="Switch session" />}
    </MenuTrigger>
  )
}
