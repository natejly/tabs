import type { CodeSession } from '@boathouse/protocol'
import { currentItem, stageGet } from '../../../lib/stage'
import { showToast } from '../../../lib/toast'
import { pushUndo } from '../../../lib/undoStack'
import { uiPrefs } from '../../../lib/uiPrefs'
import { t } from '../../../../../shared/i18n'
import { askConfirm } from '../../../ui'
import { codeApi } from '../api'
import { enqueue, isOffline } from './offlineQueue'
import { advanceFromOpen } from './settleAdvance'

type Load = () => unknown
const names = (l: readonly CodeSession[]): string => (l.length === 1 ? `"${l[0]!.title}"` : `${l.length} sessions`)

/** The coding session whose tab is in front, if one is. */
export const currentSessionId = (): string | null => { const it = currentItem(stageGet()); return it?.kind === 'code' ? it.ref : null }

/** Pin or unpin (a settled session cannot be pinned). One Undo for the whole batch. */
export async function pinMany(list: readonly CodeSession[], on: boolean, load: Load): Promise<void> {
  const todo = list.filter((s) => !!s.pinnedAt !== on && !(on && s.settledAt))
  if (!todo.length) return
  if (!on && uiPrefs().confirmUnpin && !(await askConfirm({ title: todo.length === 1 ? t('Unpin this session?') : t('Unpin {v0} sessions?', { v0: todo.length }), body: t('{v0} leaves the pinned rows. Settings > General > Confirmations turns this question off.', { v0: names(todo) }), confirmLabel: t('Unpin') }))) return // Settings > General > Confirm before unpinning
  await Promise.all(todo.map((s) => codeApi.pin(s.id, on)))
  await load()
  pushUndo(`${on ? 'Pinned' : 'Unpinned'} ${names(todo)}`, async () => { await Promise.all(todo.map((s) => codeApi.pin(s.id, !on).catch(() => undefined))); await load() }, { kind: 'pin' })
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
  if (queued) showToast(`Offline: ${queued === 1 ? 'it ' + (on ? 'settles' : 'comes back') : `${queued} sessions ${on ? 'settle' : 'come back'}`} when Tabs reconnects`, { ms: 6000 })
  if (done.length) pushUndo(`${on ? 'Settled' : 'Brought back'} ${names(done)}`, async () => { await Promise.all(done.map((s) => codeApi.settle(s.id, !on).catch(() => undefined))); await load() }, { kind: 'settle' })
}

/** Move into a group (null = out of any group). Undo puts each back where it was. */
export async function groupMany(list: readonly CodeSession[], groupId: string | null, load: Load): Promise<void> {
  const todo = list.filter((s) => (s.groupId ?? null) !== groupId)
  if (!todo.length) return
  await Promise.all(todo.map((s) => codeApi.setGroup(s.id, groupId)))
  await load()
  pushUndo(groupId ? `Grouped ${names(todo)}` : `Removed ${names(todo)} from the group`, async () => { await Promise.all(todo.map((s) => codeApi.setGroup(s.id, s.groupId ?? null).catch(() => undefined))); await load() }, { kind: 'group' })
}

export const markUnread = (list: readonly CodeSession[], on: boolean, load: Load): Promise<unknown> => Promise.all(list.map((s) => codeApi.unread(s.id, on))).then(load)
export const regenTitles = (list: readonly CodeSession[], load: Load): Promise<unknown> => Promise.all(list.map((s) => codeApi.regenTitle(s.id).catch(() => undefined))).then(load)

/** Put text on the clipboard and say what was copied. */
export function copyText(text: string, what: string): void {
  void navigator.clipboard.writeText(text).then(() => showToast(`Copied ${what}`, { ms: 2000 }), () => showToast(`Could not copy ${what}`))
}

/** The first pull request on a session (the one it opened, else one linked by hand). */
export async function firstPr(id: string): Promise<string | undefined> { return (await codeApi.linkedPrs(id).catch(() => []))[0]?.url }
export const prNumber = (url: string): string | undefined => /(\d+)\/?$/.exec(url)?.[1]
export async function copyPr(id: string, what: 'url' | 'number'): Promise<void> {
  const url = await firstPr(id)
  const v = url && (what === 'url' ? url : prNumber(url))
  if (v) copyText(v, what === 'url' ? 'the pull request link' : `pull request #${v}`); else showToast('No pull request is linked to this session', { ms: 3000 })
}
