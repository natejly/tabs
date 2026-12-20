import type { CodeSession } from '@boathouse/protocol'
import { t, tn } from '../../../../../shared/i18n'
import { errText } from '../../../api'
import { showError, showToast } from '../../../lib/toast'
import { codeApi } from '../api'
import { itemFor, openItem, stageDispatch, stageGet } from '../../../lib/stage'
import { recent } from './model'

/** After settling an open session, the one to show next: the row below it in the list, else the one above. */
export const nextAfter = <T extends { id: string }>(rows: readonly T[], id: string): T | undefined => { const i = rows.findIndex((r) => r.id === id); return rows[i + 1] ?? rows[i - 1] }

/** If the session's own tab is the one in front, close it and open the next session (T3: settling the open thread advances to the next one). `order` is the visible list; without it the server's list decides. */
export async function advanceFromOpen(settled: Pick<CodeSession, 'id'>, order?: readonly CodeSession[]): Promise<void> {
  const st = stageGet()
  const item = st.items.find((i) => i.id === st.current && i.kind === 'code' && i.ref === settled.id)
  if (!item) return
  const rows = order ?? recent(await codeApi.sessions({ settled: false }), (id) => id).rows
  const next = nextAfter(rows, settled.id)
  stageDispatch({ t: 'close', id: item.id })
  if (next) openItem(itemFor({ type: 'code', id: next.id, title: next.title }, item.botId))
}

/** ⌘⇧S: settle the session whose tab is in front, then advance. Quietly nothing when the front tab is not a session; a running one says why not. */
export async function settleOpenSession(): Promise<void> {
  const st = stageGet()
  const item = st.items.find((i) => i.id === st.current && i.kind === 'code')
  if (!item) return
  try {
    await codeApi.settle(item.ref, true)
    showToast(t('Settled "{title}"', { title: item.title }), { ms: 6000, undo: { label: t('Undo'), run: () => void codeApi.settle(item.ref, false).catch((e) => showError(errText(e))) } })
    await advanceFromOpen({ id: item.ref })
  } catch (e) { showError(errText(e)) }
}
