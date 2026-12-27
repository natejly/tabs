import { fmtList, localeTag, t, tn } from '../../../shared/i18n'

/** What a chat can be waiting on. A plugin that cannot tell says 'task'. */
export type WorkKind = 'agent' | 'command' | 'monitor' | 'workflow' | 'task'
/** One piece of work running behind a chat, as its plugin reports it to the "Waiting on ..." row (components/BackgroundWork). */
export interface WorkItem {
  /** What a stop names. */
  id: string
  kind: WorkKind
  label: string
  startedAt?: number
  /** Said beside the kind in Details: the model a subagent runs on. */
  note?: string
  /** Nothing can stop it yet: it is counted and listed without a Stop. */
  fixed?: boolean
  /** It has a view of its own to open. */
  opens?: boolean
  /** It has a place in the transcript to jump to. */
  shows?: boolean
}

const ORDER: readonly WorkKind[] = ['agent', 'command', 'monitor', 'workflow', 'task']
const counted = (k: WorkKind, n: number): string =>
  k === 'agent' ? tn(n, '{n} subagent', '{n} subagents')
    : k === 'command' ? tn(n, '{n} command', '{n} commands')
      : k === 'monitor' ? tn(n, '{n} monitor', '{n} monitors')
        : k === 'workflow' ? tn(n, '{n} workflow', '{n} workflows')
          : tn(n, '{n} background task', '{n} background tasks')
export const kindName = (k: WorkKind): string =>
  k === 'agent' ? t('Subagent') : k === 'command' ? t('Command') : k === 'monitor' ? t('Monitor') : k === 'workflow' ? t('Workflow') : t('Background task')

/** "8 subagents, 1 command and 2 monitors": every kind that has any, always in the same order. Empty for no items. */
export function countsOf(items: readonly Pick<WorkItem, 'kind'>[]): string {
  const parts = ORDER.map((k) => [k, items.filter((i) => i.kind === k).length] as const).filter(([, n]) => n > 0).map(([k, n]) => counted(k, n))
  return localeTag() ? fmtList(parts) : new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' }).format(parts) // en-GB: no comma before "and"
}
export const waitingLine = (items: readonly Pick<WorkItem, 'kind'>[]): string => (items.length ? t('Waiting on {what}', { what: countsOf(items) }) : '')

/** The item that began last: the one the row describes. With no times, the last one reported. */
export function newestOf<T extends Pick<WorkItem, 'startedAt'>>(items: readonly T[]): T | undefined {
  return items.reduce<T | undefined>((a, b) => (!a || (b.startedAt ?? 0) >= (a.startedAt ?? 0) ? b : a), undefined)
}

/** First line of a task's own words, for one row: a raw multi-line command is never the label. */
export const oneLine = (s: string): string => s.trim().split('\n')[0]!.replace(/\s+/g, ' ').trim()

/** Shows a log and keeps it current: read again `ms` after each answer, until the returned stop. A read that fails leaves what is on screen; only when nothing is does it say so. */
export function followLog(read: () => Promise<string>, show: (text: string) => void, ms = 2000): () => void {
  let on = true, shown = false, timer: ReturnType<typeof setTimeout> | undefined
  const pull = (): void => {
    read().then((text) => { if (on) { shown = true; show(text || t('No output yet')) } }, () => { if (on && !shown) show(t('Could not read the output')) })
      .finally(() => { if (on) timer = setTimeout(pull, ms) })
  }
  pull()
  return () => { on = false; clearTimeout(timer) }
}
