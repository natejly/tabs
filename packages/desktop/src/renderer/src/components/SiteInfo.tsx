import type { SitePermissions, SitePermKind } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { KIND_LABEL } from '../../../shared/sitePermLabels'
import { siteInfo } from '../../../shared/siteInfo'
import { Icon } from './icons'
import { frontProfile } from '../lib/webProfiles'
import { Button, Popover, Select } from '../ui'

const CHOICES = [{ value: 'ask', label: 'Ask' }, { value: 'allow', label: 'Allow' }, { value: 'block', label: 'Block' }]

/**
 * The address bar's leading icon as a button (Chrome's page info): "Not secure" beside it for plain http, and a bubble with the connection, the site's saved permissions
 * (Ask / Allow / Block, Reset) and Clear site data. Permissions are the owner's per-site answers (main/sitePermsMain.ts); the owner's browser only.
 */
export function SiteInfoButton({ url }: { url: string }) {
  const info = siteInfo(url)
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [perms, setPerms] = useState<SitePermissions>({})
  const [cleared, setCleared] = useState(false)
  const web = window.desktop?.web
  useEffect(() => { if (open) { setCleared(false); void web?.sitePermissions.get().then(setPerms).catch(() => {}) } }, [open, web])
  const kinds = Object.keys(KIND_LABEL) as SitePermKind[]
  if (!info) return <span className="ab-ico"><Icon name="info" size={16} /></span>
  const row = perms[info.origin] ?? {}
  const set = (k: SitePermKind, v: string) => void web?.sitePermissions.set(info.origin, k, v as 'allow' | 'block' | 'ask').then(setPerms).catch(() => {})
  return (
    <>
      <Button ref={ref} variant="ghost" size="sm" className={`ab-ico site-info ${info.kind}`} icon={info.kind === 'secure' ? 'lock' : 'info'} aria-label={`Site information: ${info.connection}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>{info.label ?? undefined}</Button>
      {open && (
        <Popover anchor={ref} onClose={() => setOpen(false)} side="bottom" align="start" role="dialog" label="Site information" className="site-info-card">
          <div className="si-head"><strong className="truncate">{info.host}</strong><span className={`si-conn ${info.kind}`}>{info.connection}</span></div>
          {web && (
            <div className="si-perms" role="group" aria-label="Permissions">
              {kinds.map((k) => <div key={k} className="si-perm"><span>{KIND_LABEL[k]}</span><Select label={`${KIND_LABEL[k]} for ${info.host}`} value={row[k] ?? 'ask'} options={CHOICES} onChange={(v) => set(k, v)} /></div>)}
            </div>
          )}
          <div className="si-act">
            {web && <Button size="sm" disabled={!Object.keys(row).length} onClick={() => void web.sitePermissions.forget(info.origin).then(setPerms).catch(() => {})}>Reset permissions</Button>}
            {web?.clearSiteData && <Button size="sm" onClick={() => void web.clearSiteData(info.origin, frontProfile()).then(() => setCleared(true)).catch(() => {})}>{cleared ? 'Cleared' : 'Clear site data'}</Button>}
          </div>
        </Popover>
      )}
    </>
  )
}
