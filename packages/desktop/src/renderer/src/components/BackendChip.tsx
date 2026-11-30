import type { BackendView } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { notifyError, useApp } from '../context'
import { on } from '../lib/bus'
import { runningOf, statusLabel, statusOf, switchTo, useBackends } from '../lib/backends'
import { Button, Dialog, Menu, type MenuEntry } from '../ui'
import { PairWithHome } from '../plugins/devices/SettingsDevices'
import { Icon } from './icons'
import './backendchip.css'

/** The title bar's backend switcher: a chip with the backend this window is connected to; its menu lists every paired backend with its status. Also opened by ⌘K > "Switch backend…". */
export function BackendChip() {
  const { list, status, refresh, reload } = useBackends()
  const [open, setOpen] = useState(false)
  const [pairing, setPairing] = useState(false)
  const { navigate } = useApp()
  const anchor = useRef<HTMLButtonElement>(null)
  useEffect(() => on('switch-backend', () => { reload(); refresh(); setOpen(true) }), [reload, refresh])
  const cur = runningOf(list)
  if (!window.desktop.listBackends || !cur) return null
  const pick = (b: BackendView) => { void switchTo(b, statusOf(status, b.id)).then((e) => { if (e) notifyError(e) }) }
  const items: MenuEntry[] = [
    ...list.map((b): MenuEntry => ({
      label: b.name,
      desc: `${b.kind === 'local' ? 'This computer' : new URL(b.url).host} · ${statusLabel(statusOf(status, b.id))}`,
      checked: b.running,
      icon: b.kind === 'local' ? 'laptop' : 'globe',
      onSelect: () => { if (!b.running) pick(b) },
    })),
    'sep',
    { label: 'Pair a new backend…', icon: 'plus', onSelect: () => setPairing(true) },
    { label: 'Backend settings…', icon: 'settings', onSelect: () => navigate('settings:backends') },
  ]
  const st = statusOf(status, cur.id)
  return (
    <>
      <Button ref={anchor} variant="ghost" size="sm" className="backend-chip" data-testid="backend-chip" aria-haspopup="menu" aria-expanded={open}
        aria-label={`Backend: ${cur.name}`} tip="Switch backend" onClick={() => { if (!open) { reload(); refresh() } setOpen((o) => !o) }}>
        <span className={`dot ${st === 'online' ? 'ok' : st === 'offline' ? 'bad' : 'idle'}`} aria-hidden="true" />
        <span className="backend-chip-name truncate">{cur.name}</span>
        <Icon name="chevronDown" size={12} />
      </Button>
      {pairing && <Dialog title="Pair a new backend" size="md" onClose={() => { setPairing(false); reload(); refresh() }}><PairWithHome /></Dialog>}
      {open && <Menu anchor={anchor} items={items} label="Backends" side="bottom" align="end" onClose={() => setOpen(false)} />}
    </>
  )
}
