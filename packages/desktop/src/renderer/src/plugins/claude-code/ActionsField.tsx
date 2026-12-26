import { CODE_ACTION_ICONS, keysText, type CodeProjectAction, type CodeRepo } from '@boathouse/protocol'
import { useApp } from '../../context'
import { Button, Field, Select } from '../../ui'
import { effective, rebind } from '../../../../shared/keybindings'
import { t } from '../../../../shared/i18n'

const FLAGS = ['runOnWorktreeCreate', 'async', 'runOnSettle', 'stopOnSettle', 'autoOpenPreview'] as const
const KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `Mod+Alt+Shift+${n}`)

/** The owner's own actions for a project (saved with the page), over the project file's. A key is a keybinding rule, `script.<id>.run`. */
export function ActionsField({ r, patch }: { r: CodeRepo; patch(p: Partial<CodeRepo>): void }) {
  const { settings, patchSettings } = useApp()
  const mac = /Mac/.test(navigator.platform)
  const rules = settings.keybindings ?? []
  const bound = effective(rules)
  const list = r.actions ?? []
  const set = (id: string, p: Partial<CodeProjectAction>) => patch({ actions: list.map((a) => (a.id === id ? { ...a, ...p } : a)) })
  const labels: Record<(typeof FLAGS)[number], string> = { runOnWorktreeCreate: t('Run when a new worktree is made'), async: t('The agent waits for it'), runOnSettle: t('Run when the session is settled'), stopOnSettle: t('Stop when the session is settled'), autoOpenPreview: t('It is a server: open its page') }
  const icons: Record<(typeof CODE_ACTION_ICONS)[number], string> = { play: t('Run'), test: t('Test'), lint: t('Lint'), configure: t('Set up'), build: t('Build'), debug: t('Debug') }
  return <Field label={t('Actions')}>
    {() => <div className="stack gap-3" data-testid="repo-actions">
      <span className="hint">{t('Your own commands for this project. Run them from the session details or search; {var} is the first of ten ports kept for each worktree.', { var: '$TABS_PORT' })}</span>
      {list.map((a) => <div key={a.id} className="stack gap-1" data-testid="repo-action">
          <input aria-label={t('Action name')} placeholder={t('Name')} value={a.name} onChange={(e) => set(a.id, { name: e.target.value })} />
          <input className="mono" aria-label={t('Command')} placeholder={t('Command')} value={a.command} onChange={(e) => set(a.id, { command: e.target.value })} />
        <div className="row gap">
          <Select label={t('Icon')} value={a.icon ?? 'play'} options={CODE_ACTION_ICONS.map((i) => ({ value: i, label: icons[i] }))} onChange={(v) => set(a.id, { icon: v as CodeProjectAction['icon'] })} />
          <Select label={t('Keyboard shortcut')} value={bound[`script.${a.id}.run`]?.key ?? ''} onChange={(v) => void patchSettings({ keybindings: rebind(rules, `script.${a.id}.run`, v || undefined) })}
            options={[{ value: '', label: t('No shortcut') }, ...[...new Set([...KEYS, ...(bound[`script.${a.id}.run`] ? [bound[`script.${a.id}.run`]!.key] : [])])].map((k) => ({ value: k, label: keysText(k.replace(/\+/g, ' ').replace('Alt', 'Opt'), mac) }))]} />
          <Button type="button" size="sm" variant="ghost" icon="trash" aria-label={t('Remove {name}', { name: a.name })} tip={t('Remove')} onClick={() => patch({ actions: list.filter((x) => x.id !== a.id) })} />
        </div>
        <div className="stack gap-1">{FLAGS.filter((f) => f !== 'async' || a.runOnWorktreeCreate).map((f) => <label key={f} className="check"><input type="checkbox" checked={f === 'async' ? a.async === false : !!a[f]} onChange={(e) => set(a.id, { [f]: f === 'async' ? !e.target.checked : e.target.checked })} />{labels[f]}</label>)}</div>
      </div>)}
      <div><Button type="button" size="sm" data-testid="repo-action-add" onClick={() => patch({ actions: [...list, { id: `own-${Math.random().toString(36).slice(2, 8)}`, name: '', command: '' }] })}>{t('Add action')}</Button></div>
    </div>}
  </Field>
}
