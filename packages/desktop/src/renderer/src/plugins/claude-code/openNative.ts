import type { CodeSession } from '@tabs/protocol'
import { showToast } from '../../lib/toast'
import { askConfirm } from '../../ui'
import { t } from '../../../../shared/i18n'
import { codeApi } from './api'
import { nativeOpen } from './nativeApp'

const BUSY = new Set(['running', 'waiting', 'queued'])
/** Open a session in Claude or Codex. Two programs must not write to one conversation: between turns Tabs lets go of it first; during a turn the owner only looks. */
export async function openNative(listed: CodeSession): Promise<void> {
  const s = await codeApi.session(listed.id).catch(() => listed) // the row can be seconds old
  const n = nativeOpen(s, true) // the callers offer it only for a folder on this computer
  if (!n || n.why || !s.sdkSessionId) { if (n?.why) showToast(n.why); return }
  const { app } = n, busy = BUSY.has(s.state)
  if (busy && !(await askConfirm({ title: t('Open in {app} while it works?', { app }), body: t('{app} may show it only up to now. Do not send messages there until this turn is over, or the two copies of the conversation go separate ways.', { app }), confirmLabel: t('Open to look') }))) return
  if (!busy && s.live) {
    if (!(await askConfirm({ title: t('Open in {app}?', { app }), body: t('Tabs ends its side first, with anything the session left running in the background. A message here continues it in Tabs again.'), confirmLabel: t('Open in {app}', { app }) }))) return
    await codeApi.stop(s.id)
  }
  const r = await window.desktop.coding!.openNative(n.engine, s.sdkSessionId)
  if (r !== 'opened') showToast(r === 'no-app' ? t('{app} is not installed on this computer', { app }) : t('Could not open {app}', { app }))
}
