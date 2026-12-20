import type { LoginCandidate } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { Banner, Button, Checkbox, Modal, Select, type SelectOption } from '../../ui'
import { confirmSensitive, SENSITIVE_WARNING, WARNING } from './lib'
import { t } from '../../../../shared/i18n'
import './chromeimport.css'

const ALL = 'all'
export const COPY_NOTE = 'Only the sites you tick are copied, from your Chrome import on this computer to the server where the Bot runs. Session cookies are kept encrypted on the server and expire on their own. Passwords, if you include them, are used only to fill that site’s sign-in form in the Bot’s browser: the Bot is never shown one.'

/**
 * Settings > Browser > Logins for Bots > "Copy logins from my Chrome". Pick a Bot (or all), tick the sites (nothing is ticked for you; a bank or other sensitive site needs its name typed), then Copy.
 * This computer decrypts and sends them (window.desktop.botLogins); this window only ever names Bots and sites, and sees counts back. It is the only way a login is copied: nothing here runs on its own.
 */
export function CopyLoginsSheet({ onClose, onDone, preset }: { onClose(): void; onDone(): void; /** Refresh opens it with the Bot and site already chosen (still unticked-by-default rules apply to everything else). */ preset?: { agentId: string; site: string } }) {
  const desktop = window.desktop?.botLogins
  const { agents, toast } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot' && !a.archived)
  const [target, setTarget] = useState(preset?.agentId ?? ALL)
  const [list, setList] = useState<LoginCandidate[] | null>(null)
  const [q, setQ] = useState('')
  const [on, setOn] = useState<Set<string>>(new Set(preset ? [preset.site] : []))
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [passwords, setPasswords] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { void desktop?.candidates().then(setList).catch(() => setList([])) }, [desktop])
  const shown = useMemo(() => (list ?? []).filter((c) => !q.trim() || c.site.includes(q.trim().toLowerCase())), [list, q])
  if (!desktop) return null
  const options: SelectOption[] = [{ value: ALL, label: t('All Bots') }, ...bots.map((b) => ({ value: b.id, label: b.name }))]
  const picked = (list ?? []).filter((c) => on.has(c.site))
  const risky = picked.filter((c) => c.sensitive)
  const confirmed = risky.filter((c) => typed[c.site]?.trim().toLowerCase() === c.site)
  const ready = picked.length > 0 && confirmed.length === risky.length && !busy
  const toggle = (site: string, v: boolean) => setOn((s) => { const n = new Set(s); if (v) n.add(site); else n.delete(site); return n })
  const go = async () => {
    setBusy(true); setErr('')
    const r = await desktop.copy({ agentIds: target === ALL ? 'all' : [target], sites: picked.map((c) => c.site), passwords, confirmed: confirmed.map((c) => c.site) }).catch((e) => ({ ok: false as const, error: errText(e), copied: [] }))
    setBusy(false)
    if (!r.ok) { setErr(r.error ?? 'Nothing was copied.'); return }
    const sites = new Set(r.copied.map((c) => c.site))
    toast(sites.size ? `Copied ${sites.size} login${sites.size === 1 ? '' : 's'} to ${target === ALL ? 'your Bots' : bots.find((b) => b.id === target)?.name ?? 'the Bot'}` : 'Nothing to copy for those sites')
    onDone(); onClose()
  }
  return (
    <Modal title={t('Copy logins from my Chrome')} onClose={onClose} size="sm" dismissable={!busy}>
      <div className="cis">
        <p className="cis-sub">{COPY_NOTE}</p>
        {err && <Banner kind="error" onDismiss={() => setErr('')}>{err}</Banner>}
        <label className="cis-field">{t('Copy to')}
          <Select label={t('Copy to')} value={target} options={options} onChange={setTarget} />
        </label>
        <label className="cis-field">{t('Sites you are signed in to')}
          <input aria-label={t('Search sites')} type="search" placeholder={t('Search sites')} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="cis-wants cis-sites" role="group" aria-label={t('Sites to copy')} data-testid="copy-sites">
          {list === null && <p className="cis-note">{t('Looking…')}</p>}
          {list !== null && list.length === 0 && <p className="cis-note">{t('No signed-in sites found. Import from Chrome first (above).')}</p>}
          {list !== null && list.length > 0 && shown.length === 0 && <p className="cis-note">{t('No site matches that.')}</p>}
          {shown.map((c) => (
            <div key={c.site} className="cis-site">
              <Checkbox className="cis-want" checked={on.has(c.site)} onChange={(v) => toggle(c.site, v)} label={<><span><strong>{c.site}</strong><span className="cis-s">{[c.cookies ? `${c.cookies} cookie${c.cookies === 1 ? '' : 's'}` : '', c.passwords ? `${c.passwords} saved password${c.passwords === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}{c.sensitive ? t(' · can move money or reset accounts') : ''}</span></span></>} />
              {c.sensitive && on.has(c.site) && (
                <div className="cis-sens" role="group" aria-label={`Confirm ${c.site}`}>
                  <p className="cis-note">{SENSITIVE_WARNING}</p>
                  <input aria-label={confirmSensitive(c.site)} placeholder={confirmSensitive(c.site)} value={typed[c.site] ?? ''} onChange={(e) => setTyped({ ...typed, [c.site]: e.target.value })} autoComplete="off" />
                </div>
              )}
            </div>
          ))}
        </div>
        <Checkbox className="cis-want" checked={passwords} onChange={setPasswords} label={<><span><strong>{t('Also copy the saved passwords for these sites')}</strong><span className="cis-s">{t('Kept encrypted on the server and used only to fill the sign-in form in the Bot’s browser. Never shown to the Bot.')}</span></span></>} />
        {picked.length > 0 && <p className="cis-note">{WARNING}</p>}
        <div className="cis-act"><Button type="button" size="sm" onClick={onClose} disabled={busy}>{t('Cancel')}</Button><Button type="button" size="sm" variant="primary" disabled={!ready} loading={busy} onClick={() => void go()}>{picked.length ? `Copy ${picked.length} login${picked.length === 1 ? '' : 's'}` : t('Copy')}</Button></div>
      </div>
    </Modal>
  )
}
