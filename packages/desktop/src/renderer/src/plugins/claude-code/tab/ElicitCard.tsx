import type { CodeElicit, CodeElicitAnswer } from '@tabs/protocol'
import { useState } from 'react'
import { errText } from '../../../api'
import { Banner, Button, Checkbox, Field, Select } from '../../../ui'
import { tabApi } from './api'
import { visible } from './clean'
import { t } from '../../../../../shared/i18n'

type Fields = NonNullable<CodeElicit['fields']>
type Vals = Record<string, string | boolean>

/** Starting values: booleans off, the rest empty (an enum is picked, never guessed). */
export const elicitStart = (fields: Fields = []): Vals => Object.fromEntries(fields.map((f) => [f.name, f.type === 'boolean' ? false : '']))

/** The form's answer: numbers as numbers, empty optional fields left out; `missing` names required fields still empty or a number that is not one. */
export function elicitContent(fields: Fields, vals: Vals): { content: Record<string, string | number | boolean>; missing: string[] } {
  const content: Record<string, string | number | boolean> = {}
  const missing: string[] = []
  for (const f of fields) {
    const v = vals[f.name]
    if (f.type === 'boolean') { content[f.name] = v === true; continue }
    const t = typeof v === 'string' ? v.trim() : ''
    if (!t) { if (f.required) missing.push(f.label || f.name); continue }
    if (f.type === 'number') { const n = Number(t); if (Number.isFinite(n)) content[f.name] = n; else missing.push(f.label || f.name); continue }
    content[f.name] = t
  }
  return { content, missing }
}

/** Only a web link opens; anything else is shown, not followed. */
export const elicitLink = (url?: string): string | undefined => { try { const u = new URL(url ?? ''); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined } catch { return undefined } }

/** An MCP server asks the owner something (elicitation): a link to open (a sign-in) or a short form. The answer goes back to the server through the session. */
export function ElicitCard({ sessionId, e, onDone }: { sessionId: string; e: CodeElicit; onDone(): void }) {
  const fields = e.fields ?? []
  const [vals, setVals] = useState<Vals>(() => elicitStart(fields))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const link = e.mode === 'url' ? elicitLink(e.url) : undefined
  const form = elicitContent(fields, vals)
  const send = async (action: CodeElicitAnswer['action'], content?: CodeElicitAnswer['content']) => {
    setBusy(true); setErr(null)
    try { await tabApi.elicit(sessionId, { id: e.id, action, ...(content ? { content } : {}) }); onDone() } catch (x) { setErr(errText(x)); setBusy(false) }
  }
  const set = (k: string, v: string | boolean) => setVals((p) => ({ ...p, [k]: v }))
  return (
    <section className="ct-question ct-askroot ct-elicit g-card waits" data-testid="ct-elicit" data-mode={e.mode} aria-label={`Request from ${e.server}`} tabIndex={-1}>
      <header className="ct-plan-head"><strong className="truncate">{t('{v0} asks', { v0: visible(e.server) })}</strong></header>
      {e.message && <p className="ct-elicit-msg">{visible(e.message)}</p>}
      {e.mode === 'url'
        ? <div className="ct-elicit-link">
            <Button size="sm" variant="secondary" icon="globe" disabled={!link} onClick={() => { if (link) window.open(link) }}>{t('Open link')}</Button>
            <span className="ct-elicit-url truncate">{link ? new URL(link).host : t('No web link was given')}</span>
          </div>
        : fields.map((f) => {
            const label = <>{visible(f.label || f.name)}{f.required && <span className="ct-elicit-req"> {t(' (required)')}</span>}</>
            const v = vals[f.name]
            if (f.type === 'boolean') return <div key={f.name} className="ct-elicit-field"><Checkbox checked={v === true} onChange={(on) => set(f.name, on)} label={label} />{f.description && <p className="ct-elicit-desc">{visible(f.description)}</p>}</div>
            if (f.type === 'enum') {
              const opts = (f.options ?? []).map((o) => ({ value: o, label: visible(o) }))
              return <div key={f.name} className="ct-elicit-field"><span className="ct-elicit-label">{label}</span><Select label={visible(f.label || f.name)} value={typeof v === 'string' ? v : ''} options={opts} onChange={(x) => set(f.name, x)} />{f.description && <p className="ct-elicit-desc">{visible(f.description)}</p>}</div>
            }
            return (
              <Field key={f.name} label={label}>
                {(id) => <><input id={id} className="ct-plan-reason" type={f.type === 'number' ? 'number' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} aria-required={f.required || undefined} maxLength={2000} value={typeof v === 'string' ? v : ''} onChange={(x) => set(f.name, x.target.value)} />{f.description && <p className="ct-elicit-desc">{visible(f.description)}</p>}</>}
              </Field>
            )
          })}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      <div className="ct-plan-actions">
        {e.mode === 'url'
          ? <><Button size="sm" variant="primary" disabled={busy} onClick={() => void send('accept')}>{t('Done')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void send('cancel')}>{t('Cancel')}</Button></>
          : <><Button size="sm" variant="primary" disabled={busy || form.missing.length > 0} tip={form.missing.length ? `Fill in: ${form.missing.join(', ')}` : undefined} onClick={() => void send('accept', form.content)}>{t('Submit')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void send('decline')}>{t('Decline')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void send('cancel')}>{t('Cancel')}</Button></>}
      </div>
    </section>
  )
}
