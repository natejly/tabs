import { useState } from 'react'
import { PROJECT_COLORS, type CodeGroup } from '@boathouse/protocol'
import { errText } from '../../../api'
import { Banner, Button, Dialog, Field, Select } from '../../../ui'
import { t } from '../../../../../shared/i18n'

export const COLOR_OPTIONS = PROJECT_COLORS.map((c) => ({ value: c, label: c[0]!.toUpperCase() + c.slice(1) }))

/** One line of text asked for in a dialog (Rename). `run` may throw; its message shows in the dialog. */
export function NameDialog({ title, initial, cta, onClose, run }: { title: string; initial: string; cta: string; onClose(): void; run(name: string): Promise<unknown> }) {
  const [v, setV] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { if (!v.trim()) return; setBusy(true); setErr(null); try { await run(v.trim()); onClose() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Dialog size="sm" title={title} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!v.trim()} onClick={() => void go()}>{cta}</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); void go() }}><input className="grow" aria-label={t('Name')} value={v} maxLength={200} onChange={(e) => setV(e.target.value)} autoFocus onFocus={(e) => e.currentTarget.select()} /></form>
      {err && <Banner kind="error">{err}</Banner>}
    </Dialog>
  )
}

/** New group, or rename and recolour an existing one. */
export function GroupDialog({ group, onClose, run }: { group?: CodeGroup; onClose(): void; run(name: string, color: string): Promise<unknown> }) {
  const [name, setName] = useState(group?.name ?? '')
  const [color, setColor] = useState<string>(group?.color ?? 'blue')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => { if (!name.trim()) return; setBusy(true); setErr(null); try { await run(name.trim(), color); onClose() } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return (
    <Dialog size="sm" title={group ? t('Edit group') : t('New group')} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!name.trim()} onClick={() => void go()}>{group ? t('Save') : t('Create')}</Button></>}>
      <form className="stack gap-3" onSubmit={(e) => { e.preventDefault(); void go() }}>
        <input aria-label={t('Group name')} placeholder={t('Group name')} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
        <Field label={t('Colour')}>{(id) => <Select id={id} label={t('Colour')} value={color} options={COLOR_OPTIONS} onChange={setColor} />}</Field>
      </form>
      {err && <Banner kind="error">{err}</Banner>}
    </Dialog>
  )
}
