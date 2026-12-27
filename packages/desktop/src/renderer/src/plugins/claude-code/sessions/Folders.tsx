import { useEffect, useState, type DragEvent, type ReactNode } from 'react'
import { PROJECT_ICONS, type CodeGroup, type CodeRepo, type CodeSession } from '@boathouse/protocol'
import { rawFetch } from '../../../api'
import { Icon, type IconName } from '../../../components/icons'
import { Button } from '../../../ui'
import { LIST_STATE, urgentState } from './model'
import { t } from '../../../../../shared/i18n'

const dotOf = (rows: readonly CodeSession[]): string => { const st = urgentState(rows); return st === 'running' ? 'running' : st === 'needs-you' ? 'waiting' : st === 'failed' ? 'failed' : st === 'done' ? 'ended' : 'ready' }

/** Icon blobs by repo id: one read each for the window, null when the project has none. */
const iconCache = new Map<string, Promise<string | null>>()
const iconUrl = (id: string): Promise<string | null> => iconCache.get(id) ?? (iconCache.set(id, rawFetch(`/api/claude-code/repos/${encodeURIComponent(id)}/icon`).then(async (r) => (r.status === 200 ? URL.createObjectURL(await r.blob()) : null)).catch(() => null)), iconCache.get(id)!)
export const dropIconCache = (id: string): void => { iconCache.delete(id) }

/** A project's picture: its emoji, a built-in icon, its image or favicon, else a monogram, tinted with its colour. */
export function ProjectMark({ repo, label }: { repo?: Pick<CodeRepo, 'id' | 'color' | 'icon' | 'iconImage' | 'machineId'>; label: string }) {
  const [img, setImg] = useState<string | null>(null)
  const wantImg = !!repo && !repo.machineId && (!!repo.iconImage || !repo.icon)
  useEffect(() => { let live = true; if (wantImg) void iconUrl(repo!.id).then((u) => { if (live) setImg(u) }); return () => { live = false } }, [wantImg, repo?.id, repo?.iconImage])
  const icon = repo?.icon
  return (
    <span className="ss-mark" data-pc={repo?.color ?? 'slate'} aria-hidden="true">
      {icon && (PROJECT_ICONS as readonly string[]).includes(icon) ? <Icon name={icon as IconName} size={13} /> : icon ? <span>{icon}</span> : img ? <img src={img} alt="" /> : <span>{(label.trim()[0] ?? '?').toUpperCase()}</span>}
    </span>
  )
}

/** The header of a project folder or a thread group: chevron, mark, name, count, one status dot, and what the owner can do to it. Rows dropped on a group header join it. */
export function SectionHead({ open, onToggle, mark, name, count, rows, tip, actions, onDropSession, testid }: { open: boolean; onToggle(): void; mark: ReactNode; name: string; count: number; rows: readonly CodeSession[]; tip?: string; actions?: ReactNode; onDropSession?: (id: string) => void; testid?: string }) {
  const [over, setOver] = useState(false)
  const drop = onDropSession && {
    onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes('text/x-session')) { e.preventDefault(); setOver(true) } },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => { setOver(false); const id = e.dataTransfer.getData('text/x-session'); if (id) { e.preventDefault(); onDropSession(id) } },
  }
  return (
    <div className="ss-head" data-over={over ? '' : undefined} {...drop}>
      <Button variant="ghost" size="sm" className="ss-head-main" aria-expanded={open} data-testid={testid} tip={tip} onClick={onToggle}>
        <span className="ss-chev" data-open={open ? '' : undefined} aria-hidden="true"><Icon name="chevron" size={12} /></span>
        {mark}
        <span className="truncate ss-head-name">{name}</span>
        <span className="hint">{count}</span>
        {rows.length > 0 && <span className={`cs-dot ${dotOf(rows)}`} role="img" aria-label={LIST_STATE[urgentState(rows)]} />}
      </Button>
      {actions && <span className="ss-head-acts">{actions}</span>}
    </div>
  )
}

export const SIX = 6
/** Up to six rows, then Show more / Show less. */
export function Capped({ rows, open, onMore, render }: { rows: readonly CodeSession[]; open: boolean; onMore(): void; render(s: CodeSession): ReactNode }) {
  const shown = open ? rows : rows.slice(0, SIX)
  return (
    <>
      <ul className="list compact">{shown.map(render)}</ul>
      {rows.length > SIX && <Button variant="ghost" size="sm" className="ss-more" onClick={onMore}>{open ? t('Show less') : `Show ${rows.length - SIX} more`}</Button>}
    </>
  )
}

export const groupMark = (g: CodeGroup): ReactNode => <span className="ss-mark ss-gmark" data-pc={g.color} aria-hidden="true" />
