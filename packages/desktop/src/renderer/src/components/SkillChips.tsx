import { useEffect, useState } from 'react'
import { errText } from '../api'
import { Button, Dialog, Spinner } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'

export interface SkillChip { name: string; description: string }

/** One chip per `$skill` word in the draft: the description is its tooltip, "View instructions" shows the skill's text (read-only, without its header). `variant` picks the host composer's chip classes. */
export function SkillChips({ chips, load, variant }: { chips: SkillChip[]; load(name: string): Promise<string>; variant: 'code' | 'bot' }) {
  const [view, setView] = useState<string | null>(null)
  if (!chips.length) return null
  const ul = variant === 'code' ? 'ct-att' : 'attachments'
  const li = variant === 'code' ? 'ct-att-chip' : 'attachment doc'
  return (
    <>
      <ul className={ul} aria-label={t('Skills')} data-testid="skill-chips">
        {chips.map((c) => (
          <li key={c.name} className={li} title={c.description} data-testid="skill-chip">
            <Icon name="sparkle" size={14} />
            <span className="truncate">{`$${c.name}`}</span>
            <Button size="sm" variant="ghost" onClick={() => setView(c.name)}>{t('View instructions')}</Button>
          </li>
        ))}
      </ul>
      {view && <Instructions name={view} description={chips.find((c) => c.name === view)?.description ?? ''} load={load} onClose={() => setView(null)} />}
    </>
  )
}

function Instructions({ name, description, load, onClose }: { name: string; description: string; load(name: string): Promise<string>; onClose(): void }) {
  const [body, setBody] = useState<string | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let dead = false
    void load(name).then((b) => { if (!dead) setBody(b) }).catch((e) => { if (!dead) setErr(errText(e)) })
    return () => { dead = true }
  }, [name]) // eslint-disable-line react-hooks/exhaustive-deps -- `load` is a fresh closure each render
  return (
    <Dialog title={`$${name}`} size="lg" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>{t('Close')}</Button>}>
      {description && <p className="hint">{description}</p>}
      {err ? <p className="error-text" role="alert">{err}</p> : body === null ? <Spinner /> : <pre className="mono skill-body">{body}</pre>}
    </Dialog>
  )
}
