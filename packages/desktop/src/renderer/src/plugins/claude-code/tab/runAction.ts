import { askConfirm } from '../../../ui'
import { errText } from '../../../api'
import { emit } from '../../../lib/bus'
import { itemFor, openItem } from '../../../lib/stage'
import { previewLabel } from '../../../../../shared/previewUrl'
import { t } from '../../../../../shared/i18n'
import { viewApi, type ProjectAction } from './viewApi'

/** The picture each icon the project file or Settings may name is drawn with (ui.tsx has no rocket, flask or bug). */
export const ACTION_ICON = { play: 'play', test: 'check', lint: 'code', configure: 'settings', build: 'tool', debug: 'terminal' } as const

/** A project action from ⌘K or its shortcut: the exact command is shown first, as in the Details menu (the server runs only the command named). */
export async function confirmAndRun(s: { id: string; agentId: string }, a: ProjectAction, toast: (text: string) => void): Promise<void> {
  if (!(await askConfirm({ title: t('Run {name}?', { name: a.name }), body: a.command, confirmLabel: t('Run') }))) return
  try {
    const r = await viewApi.runAction(s.id, a.id, a.command)
    if (r.previewUrl && a.autoOpenPreview) openItem(itemFor({ type: 'preview', id: r.previewUrl, kind: 'url', title: previewLabel(r.previewUrl) }, s.agentId))
    toast(r.running ? t('{name} is running', { name: a.name }) : r.ok ? t('{name} finished', { name: a.name }) : t('{name} failed. The output is in the session.', { name: a.name }))
  } catch (e) { toast(errText(e)) } finally { emit('code:update', { sessionId: s.id }) }
}
