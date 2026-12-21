import { Banner, Button, Dialog } from '../../../ui'
import type { ScriptInfo, Scripts } from './viewApi'
import { t } from '../../../../../shared/i18n'
import './view.css'

/** The sheet every script run goes through: what will run (the package manager's real path, the script and its pre/post hooks) and a red warning for package-manager files the agent changed. */
export function ConfirmRun({ info, script, busy, onRun, onClose }: { info: Scripts; script: ScriptInfo; busy: boolean; onRun: () => void; onClose: () => void }) {
  const hooks = [script.pre && { label: `pre${script.name}`, body: script.pre }, script.post && { label: `post${script.name}`, body: script.post }].filter(Boolean) as { label: string; body: string }[]
  return (
    <Dialog title={`Run ${script.name}?`} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant={info.changed.length ? 'danger' : 'primary'} icon="play" loading={busy} disabled={!info.pmPath} onClick={onRun}>{t('Run')}</Button></>}>
      <div className="tv-confirm" data-testid="script-confirm">
        {info.changed.length > 0 && <Banner kind="error">{t('The agent changed {v0} since this session started. These files decide what runs, so read the script before you run it.', { v0: info.changed.join(', ') })}</Banner>}
        {!info.baseKnown && <p className="hint">{t('Could not compare with the session\'s starting point, so changes to package.json, .npmrc and the lockfiles are not flagged.')}</p>}
        {info.pmError && <Banner kind="error">{info.pmError}</Banner>}
        <p className="tv-cmd">{t('{v0} run {name}', { v0: info.pmPath ?? info.pm, name: script.name })}</p>
        <p className="hint">{t('This runs the project\'s own code on the computer this session runs on, in its worktree, as you.')}</p>
        <p className="hint">{script.name}</p>
        <pre className="tv-body">{script.command}</pre>
        {hooks.map((h) => <div key={h.label}><p className="hint">{t('{label} also runs {v1}', { label: h.label, v1: h.label.startsWith('pre') ? 'first' : 'after' })}</p><pre className="tv-body">{h.body}</pre></div>)}
      </div>
    </Dialog>
  )
}
