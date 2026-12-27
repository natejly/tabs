import type { CodeSession } from '@boathouse/protocol'
import { t, tn } from '../../../../../shared/i18n'
import { frontSessionId } from './front'
import { showToast } from '../../../lib/toast'
import { pushUndo } from '../../../lib/undoStack'
import { uiPrefs } from '../../../lib/uiPrefs'
import { askConfirm } from '../../../ui'
import { codeApi } from '../api'
import { enqueue, isOffline } from './offlineQueue'
import { advanceFromOpen } from './settleAdvance'

type Load = () => unknown
const names = (l: readonly CodeSession[]): string => (l.length === 1 ? `"${l[0]!.title}"` : tn(l.length, '{n} session', '{n} sessions'))

/** The coding session whose tab is in front, if one is. */
export const currentSessionId = frontSessionId

/** Pin or unpin (a settled session cannot be pinned). One Undo for the whole batch. */
export async function pinMany(list: readonly CodeSession[], on: boolean, load: Load): Promise<void> {
  const todo = list.filter((s) => !!s.pinnedAt !== on && !(on && s.settledAt))
  if (!todo.length) return
  if (!on && uiPrefs().confirmUnpin && !(await askConfirm({ title: todo.length === 1 ? t('Unpin this session?') : t('Unpin {v0} sessions?', { v0: todo.length }), body: t('{v0} leaves the pinned rows. Settings > General > Confirmations turns this question off.', { v0: names(todo) }), confirmLabel: t('Unpin') }))) return // Settings > General > Confirm before unpinning
  await Promise.all(todo.map((s) => codeApi.pin(s.id, on)))
  await load()
  pushUndo(on ? t('Pinned {what}', { what: names(todo) }) : t('Unpinned {what}', { what: names(todo) }), async () => { await Promise.all(todo.map((s) => codeApi.pin(s.id, !on).catch(() => undefined))); await load() }, { kind: 'pin' })
}

/** Settle (put away; a running one cannot be) or bring back. A tap made while the server cannot be reached waits in the offline queue and is sent when it is back. Settling the open session shows the next one (`order`: the rows as drawn). */
export async function settleMany(list: readonly CodeSession[], on: boolean, load: Load, order?: readonly CodeSession[]): Promise<void> {
  const todo = list.filter((s) => !!s.settledAt !== on && !(on && s.live))
  if (!todo.length) return
  if (on && uiPrefs().confirmArchive && !(await askConfirm({ title: todo.length === 1 ? t('Settle this session?') : t('Settle {v0} sessions?', { v0: todo.length }), body: t('{v0} moves to Settled (archived). Bring it back from there. Settings > General > Confirmations turns this question off.', { v0: names(todo) }), confirmLabel: t('Settle') }))) return // Settings > General > Confirm before archiving
  const done: CodeSession[] = []
  let queued = 0
  for (const s of todo) {
    try { await codeApi.settle(s.id, on); done.push(s) } catch (e) { if (!isOffline(e)) throw e; enqueue({ id: s.id, op: 'settle', on }); queued++ }
  }
  if (on) { const gone = new Set(done.map((s) => s.id)); for (const s of done) await advanceFromOpen(s, order?.filter((x) => x.id === s.id || !gone.has(x.id))).catch(() => undefined) }
  await load()
  if (queued) showToast(queued === 1 ? (on ? t('Offline: it settles when Tabs reconnects') : t('Offline: it comes back when Tabs reconnects')) : on ? t('Offline: {n} sessions settle when Tabs reconnects', { n: queued }) : t('Offline: {n} sessions come back when Tabs reconnects', { n: queued }), { ms: 6000 })
  if (done.length) pushUndo(on ? t('Settled {what}', { what: names(done) }) : t('Brought back {what}', { what: names(done) }), async () => { await Promise.all(done.map((s) => codeApi.settle(s.id, !on).catch(() => undefined))); await load() }, { kind: 'settle' })
}

/** Move into a group (null = out of any group). Undo puts each back where it was. */
/** A session of this computer with a project, not already continued elsewhere. Whether it is idle enough is the server's answer when it is asked. */
export const canMoveAway = (s: Pick<CodeSession, 'peer' | 'scratch' | 'continuedOn' | 'discardedAt'>): boolean => !s.peer && !s.scratch && !s.continuedOn && !s.discardedAt

export async function groupMany(list: readonly CodeSession[], groupId: string | null, load: Load): Promise<void> {
  const todo = list.filter((s) => (s.groupId ?? null) !== groupId)
  if (!todo.length) return
  await Promise.all(todo.map((s) => codeApi.setGroup(s.id, groupId)))
  await load()
  pushUndo(groupId ? t('Grouped {what}', { what: names(todo) }) : t('Removed {what} from the group', { what: names(todo) }), async () => { await Promise.all(todo.map((s) => codeApi.setGroup(s.id, s.groupId ?? null).catch(() => undefined))); await load() }, { kind: 'group' })
}

export const markUnread = (list: readonly CodeSession[], on: boolean, load: Load): Promise<unknown> => Promise.all(list.map((s) => codeApi.unread(s.id, on))).then(load)
export const regenTitles = (list: readonly CodeSession[], load: Load): Promise<unknown> => Promise.all(list.map((s) => codeApi.regenTitle(s.id).catch(() => undefined))).then(load)

/** Put text on the clipboard and say what was copied. */
export function copyText(text: string, what: string): void {
  void navigator.clipboard.writeText(text).then(() => showToast(t('Copied {what}', { what }), { ms: 2000 }), () => showToast(t('Could not copy {what}', { what })))
}

/** The first pull request on a session (the one it opened, else one linked by hand). */
export async function firstPr(id: string): Promise<string | undefined> { return (await codeApi.linkedPrs(id).catch(() => []))[0]?.url }
export const prNumber = (url: string): string | undefined => /(\d+)\/?$/.exec(url)?.[1]
export async function copyPr(id: string, what: 'url' | 'number'): Promise<void> {
  const url = await firstPr(id)
  const v = url && (what === 'url' ? url : prNumber(url))
  if (v) copyText(v, what === 'url' ? t('the pull request link') : t('pull request #{v}', { v })); else showToast(t('No pull request is linked to this session'), { ms: 3000 })
}
