import { useEffect, useRef } from 'react'
import { Icon } from '../../../components/icons'
import { isKeyLetter } from '../../../lib/keynav'
import { stageDispatch, stageGet, type StageItem } from '../../../lib/stage'
import { useTabMeta } from '../../../lib/tabKinds'
import { Button, Kbd, Spinner } from '../../../ui'
import { usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { focusComposer } from './panelBack'
import { agentsOf, usePanelEnv } from './panelEnv'
import { surfaceRows } from './surfaces'
import type { CodeSession } from '@boathouse/protocol'
import { t } from '../../../../../shared/i18n'
import './panelLauncher.css'

/** The empty panel beside a session: every surface the panel can show, each with its letter. Letters work only while it has the keyboard. */
export function PanelLauncher({ tab, focused, search }: { tab: StageItem; focused: boolean; search(): void }) {
  const { data } = usePoll(() => codeApi.session(tab.ref, true), 10_000, tab.ref)
  return data ? <Choices tab={tab} s={data} focused={focused} search={search} /> : <Spinner label={t('Loading…')} />
}

function Choices({ tab, s, focused, search }: { tab: StageItem; s: CodeSession; focused: boolean; search(): void }) {
  useTabMeta()
  const env = usePanelEnv(s, agentsOf(s.id))
  const rows = [...surfaceRows(env), { id: 'tabs', label: t('Other tabs…'), icon: 'search' as const, letter: 'o', reason: null, open: search }]
  const root = useRef<HTMLDivElement>(null)
  const items = () => [...(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
  useEffect(() => { if (focused && !root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true }) }, [focused])
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Escape') { // the Stage removes the empty pane, unless something else (the Details overlay) claims Esc: the key is the launcher's while it has the keyboard
      e.preventDefault(); e.stopPropagation()
      const { pane } = stageGet()
      if (pane !== null) stageDispatch({ t: 'cancelPane', index: pane })
      focusComposer(tab.id)
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = items(), at = all.indexOf(document.activeElement as HTMLButtonElement), step = e.key === 'ArrowDown' ? 1 : -1
      e.preventDefault()
      all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]?.focus()
      return
    }
    const hit = rows.find((r) => r.letter && isKeyLetter(e.nativeEvent, r.letter))
    if (!hit) return
    e.preventDefault()
    if (!hit.reason) hit.open()
  }
  return (
    <div ref={root} className="pl" role="group" aria-label={t('Open in the panel')} tabIndex={0} data-area-focus data-own-esc data-testid="ct-launcher" onKeyDown={onKey}>
      <div className="pl-list">
        <h3 className="pl-head">{t('Open in the panel')}</h3>
        {rows.map((r) => (
          <Button key={r.id} variant="ghost" className="pl-row" data-testid={`ct-launch-${r.id}`} disabled={!!r.reason} onClick={r.open}>
            <Icon name={r.icon} size={16} />
            <span className="pl-text"><span className="truncate">{r.label}</span>{r.reason && <span className="pl-why">{r.reason}</span>}</span>
            {r.letter && <Kbd>{r.letter.toUpperCase()}</Kbd>}
          </Button>
        ))}
      </div>
    </div>
  )
}
