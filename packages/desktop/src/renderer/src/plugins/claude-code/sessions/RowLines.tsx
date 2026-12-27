import { engineLabel, splitItem, type CodeRepo, type CodeSession, type RowLayout } from '@boathouse/protocol'
import type { ReactNode } from 'react'
import { Icon } from '../../../components/icons'
import { ProviderLogo } from '../../../components/ProviderLogo'
import { formatRelative } from '../../../lib/format'
import { t } from '../../../../../shared/i18n'
import { prHint, prsOf } from '../tab/prState'
import { ProjectMark } from './Folders'
import { stateLabel } from './model'
import { sessionPill } from './pills'

interface Ctx { project: string; now: number }
/** The row's pull request: the first one's number, state and failing or running checks, `+n` for more (linked ones included); "draft" while the PR Tabs opened is a draft. */
export const prText = (s: CodeSession): string => { const w = prHint(s); return w && s.result?.pr?.draft && s.result.pr.state === 'open' && prsOf(s)[0]?.url === s.result.pr.url ? w.replace(' open', ' draft') : w }

function item(id: string, form: string | undefined, s: CodeSession, c: Ctx): ReactNode {
  switch (id) {
    case 'title': return <span className={`item-title${form === 'wrap' ? ' ss-wrap' : ' truncate'}`} title={s.title}>{s.title}</span>
    case 'status': { const p = sessionPill(s); return p ? <span className="ss-pill" data-tone={p.tone} data-kind={p.kind} data-testid="session-pill">{p.label}</span> : null }
    case 'state': return [s.delegatedBy ? 'Helper' : '', stateLabel(s), s.peer ? `${s.peer.label}${s.peer.online ? '' : ' (offline)'}` : ''].filter(Boolean).join(' · ') || null
    case 'project': return c.project || null
    case 'branch': return s.branch ? (form === 'compact' ? <span title={s.branch} aria-label={s.branch}><Icon name="branch" size={12} /></span> : s.branch) : null
    case 'provider': return form === 'always' || (s.engine ?? 'claude-code') !== 'claude-code' ? engineLabel(s) : null
    case 'pullRequest': return prText(s) || null
    case 'time': return formatRelative(s.endedAt ?? s.startedAt ?? s.createdAt, c.now)
    default: return null
  }
}

/** One row's lines as the owner arranged them. A line with nothing to show for this session folds away; the top line always renders (it holds the title). */
export function RowLines({ layout, s, ctx }: { layout: RowLayout; s: CodeSession; ctx: Ctx }) {
  return (
    <>
      {(['top', 'middle', 'bottom'] as const).map((line) => {
        const parts = layout[line].map((v) => { const { id, form } = splitItem(v); return { id, node: id === 'spacer' ? <span className="grow" /> : item(id, form, s, ctx) } })
        const shown = parts.filter((p) => p.node !== null && p.node !== '')
        if (!shown.some((p) => p.id !== 'spacer') && line !== 'top') return null
        return <span key={line} className={line === 'top' ? 'ss-line' : 'ss-line hint ss-sub'} data-line={line}>{shown.map((p, i) => <span key={i} className={p.id === 'spacer' ? 'grow' : 'ss-item'} data-item={p.id}>{p.id === 'spacer' ? null : p.node}</span>)}</span>
      })}
    </>
  )
}

/** The pin sits in the title's line, so the time above it and the engine mark below keep their column. */
export const Pinned = () => <span className="ss-pinned" aria-label={t('Pinned')}><Icon name="pin" size={13} /></span>

/** A row of the sidebar: the project and the time, the title, then where it runs and on which provider. Used until the owner arranges the rows themself. */
export function RailLines({ s, ctx, repo }: { s: CodeSession; ctx: Ctx; repo?: CodeRepo }) {
  const pill = sessionPill(s)
  return (
    <>
      <span className="ss-line ss-rail-top hint"><ProjectMark repo={repo} label={ctx.project} /><span className="truncate">{ctx.project}</span><span className="grow" />{pill ? <span className="ss-pill" data-tone={pill.tone} data-kind={pill.kind} data-testid="session-pill">{pill.label}</span> : <span className="ss-rail-time">{formatRelative(s.endedAt ?? s.startedAt ?? s.createdAt, ctx.now)}</span>}</span>
      {s.pinnedAt ? <span className="ss-line"><span className="item-title truncate">{s.title}</span><Pinned /></span> : <span className="item-title truncate">{s.title}</span>}
      <span className="ss-line hint"><Icon name={s.branch ? 'branch' : 'laptop'} size={12} /><span className="truncate">{s.branch ?? s.machineLabel ?? s.peer?.label ?? stateLabel(s)}</span><span className="grow" /><ProviderLogo model={s.model} engine={s.engine ?? 'claude-code'} size={12} /></span>
    </>
  )
}

/** The hover card: the facts the row has no room for. */
export function RowCard({ s, ctx }: { s: CodeSession; ctx: Ctx }) {
  const rows: [string, string][] = ([['State', stateLabel(s)], ['Project', ctx.project], ['Branch', s.branch ?? ''], ['Pull request', prText(s)], ['Provider', engineLabel(s)], ['Computer', s.machineLabel ?? s.peer?.label ?? ''], ['Updated', formatRelative(s.endedAt ?? s.startedAt ?? s.createdAt, ctx.now)]] as [string, string][]).filter(([, v]) => v)
  return (
    <div className="ss-card" data-testid="session-card">
      <strong className="truncate">{s.title}</strong>
      {rows.map(([k, v]) => <span key={k}><span className="ss-card-k">{k}</span> {v}</span>)}
    </div>
  )
}
