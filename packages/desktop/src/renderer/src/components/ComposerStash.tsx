import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { clearStash, isStashKey, listStash, pushStash, stashCount, subscribeStash, takeStash, type StashDraft } from '../lib/composerStash'
import { showToast } from '../lib/toast'
import { Icon } from './icons'
import { Button, ContextMenu, Tip, type MenuItem } from '../ui'
import { t } from '../../../shared/i18n'

const age = (at: number): string => { const m = Math.round((Date.now() - at) / 60_000); return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d` }
const label = (t: string, files: number): string => (t.trim().replace(/\s+/g, ' ').slice(0, 56) || `${files} file${files === 1 ? '' : 's'}`)

/** ⌘S in a composer: stash a draft, or (empty box) bring the stash back; the button with the count opens the list. Both composers share it. */
export function useComposerStash({ mac, snapshot, apply, clear, glass }: {
  mac: boolean
  /** The draft as it stands, or null when the box is empty. */
  snapshot(): StashDraft | null
  /** Put a stashed draft back; `expired` uploads were dropped. */
  apply(d: StashDraft, expired: number): void
  clear(): void
  glass?: boolean
}): { onKeyDown(e: KeyboardEvent): boolean; button: ReactNode } {
  const count = useSyncExternalStore(subscribeStash, stashCount)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const open = () => { const r = btn.current?.getBoundingClientRect(); setAt(r ? { x: r.left, y: r.top - 8 } : { x: 80, y: 200 }) }
  useEffect(() => { if (!count) setAt(null) }, [count])
  const restore = (id: string) => {
    const r = takeStash(id); if (!r) return
    apply(r.draft, r.expired)
    if (r.expired) showToast(`${r.expired} stashed file${r.expired === 1 ? '' : 's'} expired after 24 hours: attach again.`)
  }
  const items: MenuItem[] = [...listStash().map((e): MenuItem => ({ label: `${label(e.text, (e.docs?.length ?? 0) + (e.images?.length ?? 0))} · ${age(e.at)}`, onSelect: () => restore(e.id) })), 'sep', { label: t('Clear stash'), danger: true, onSelect: clearStash }]
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!isStashKey(e, mac) || e.nativeEvent.isComposing) return false
    e.preventDefault()
    const d = snapshot()
    if (d) { if (pushStash(d)) { clear(); showToast('Draft stashed. ' + (mac ? '⌘S' : 'Ctrl+S') + ' in an empty box brings it back.') } else showToast(t('Could not stash the draft: storage is full.')); return true }
    const [first] = listStash()
    if (!first) showToast(t('Nothing stashed yet.'))
    else if (count === 1) restore(first.id)
    else open()
    return true
  }
  const button = count > 0 ? (
    <>
      <Tip label={`Stashed drafts (${count})`} side="top"><Button ref={btn} variant="ghost" size="sm" className={`cshell-icon cshell-stash${glass ? ' g-round' : ''}`} aria-label={`Stashed drafts, ${count}`} aria-haspopup="menu" aria-expanded={!!at} onClick={open}>
        <Icon name="download" /><span className="hint tnum">{count}</span>
      </Button></Tip>
      {at && <ContextMenu x={at.x} y={at.y} onClose={() => setAt(null)} items={items} />}
    </>
  ) : null
  return { onKeyDown, button }
}
