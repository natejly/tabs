import type { SitePermissions, SitePermKind } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { KIND_LABEL } from '../../../shared/sitePermLabels'
import { blockedKinds, siteInfo, type SiteTrouble } from '../../../shared/siteInfo'
import { Icon, type IconName } from './icons'
import { frontProfile } from '../lib/webProfiles'
import { Button, MenuTrigger, Popover, Select } from '../ui'
import { t } from '../../../shared/i18n'

const CHOICES = [{ value: 'ask', get label() { return t('Ask') } }, { value: 'allow', get label() { return t('Allow') } }, { value: 'block', get label() { return t('Block') } }]

/**
 * The address bar's leading icon as a button (Chrome's page info): "Not secure" beside it for plain http, and a bubble with the connection, the site's saved permissions
 * (Ask / Allow / Block, Reset) and Clear site data. Permissions are the owner's per-site answers (main/sitePermsMain.ts); the owner's browser only.
 */
export function SiteInfoButton({ url, trouble, prompt }: { url: string; trouble?: SiteTrouble; /** A pending permission request: shown in a card under the lock (not dismissed by a click elsewhere), the owner answers inside it. */ prompt?: ReactNode }) {
  const info = siteInfo(url, trouble)
  const ref = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [perms, setPerms] = useState<SitePermissions>({})
  const [cleared, setCleared] = useState(false)
  const web = window.desktop?.web
  useEffect(() => { if (open) { setCleared(false); void web?.sitePermissions.get().then(setPerms).catch(() => {}) } }, [open, web])
  const kinds = Object.keys(KIND_LABEL) as SitePermKind[]
  if (!info) return <span className="ab-ico"><Icon name="info" size={16} /></span>
  const row = perms[info.origin] ?? {}
  const set = (k: SitePermKind, v: string) => void web?.sitePermissions.set(info.origin, k, v as 'allow' | 'block' | 'ask').then((p) => { setPerms(p); changed() }).catch(() => {})
  return (
    <>
      <Button ref={ref} variant="ghost" size="sm" className={`ab-ico site-info ${info.kind}`} icon="tune" aria-label={`Site information: ${info.connection}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>{info.label ?? undefined}</Button>
      {prompt && !open && <Popover anchor={ref} onClose={() => {}} side="bottom" align="start" role="dialog" label={t('Site permission')} className="site-info-card site-perm-prompt" takeFocus={false} trapFocus={false}>{prompt}</Popover>}
      {open && (
        <Popover anchor={ref} onClose={() => setOpen(false)} side="bottom" align="start" role="dialog" label={t('Site information')} className="site-info-card">
          <div className="si-head"><strong className="truncate">{info.host}</strong><span className={`si-conn ${info.kind}`}>{info.connection}</span></div>
          {web && (
            <div className="si-perms" role="group" aria-label={t('Permissions')}>
              {kinds.map((k) => <div key={k} className="si-perm"><span>{KIND_LABEL[k]}</span><Select label={`${KIND_LABEL[k]} for ${info.host}`} value={row[k] ?? 'ask'} options={CHOICES} onChange={(v) => set(k, v)} /></div>)}
            </div>
          )}
          <div className="si-act">
            {web && <Button size="sm" disabled={!Object.keys(row).length} onClick={() => void web.sitePermissions.forget(info.origin).then((p) => { setPerms(p); changed() }).catch(() => {})}>{t('Reset permissions')}</Button>}
            {web?.clearSiteData && <Button size="sm" onClick={() => void web.clearSiteData(info.origin, frontProfile()).then(() => setCleared(true)).catch(() => {})}>{cleared ? t('Cleared') : t('Clear site data')}</Button>}
          </div>
        </Popover>
      )}
    </>
  )
}

const changed = () => window.dispatchEvent(new Event('site-perms'))
const ICON: Record<SitePermKind, IconName> = { camera: 'camera', microphone: 'mic', geolocation: 'place', notifications: 'bell', 'clipboard-read': 'copy' }

/** Chrome's blocked-permission icons: one crossed-out icon per kind the owner blocked for this site, beside the address. Its menu allows the kind or keeps blocking. */
export function BlockedPerms({ url }: { url: string }) {
  const origin = siteInfo(url)?.origin
  const [perms, setPerms] = useState<SitePermissions>({})
  const web = window.desktop?.web
  useEffect(() => {
    if (!web || !origin) return
    const load = () => void web.sitePermissions.get().then(setPerms).catch(() => {})
    load(); window.addEventListener('site-perms', load)
    return () => window.removeEventListener('site-perms', load)
  }, [web, origin, url])
  if (!web || !origin) return null
  return <>{blockedKinds(perms, origin).map((k) => {
    const kind = k as SitePermKind
    const set = (v: 'allow' | 'ask') => void web.sitePermissions.set(origin, kind, v).then((p) => { setPerms(p); changed() }).catch(() => {})
    return (
      <MenuTrigger key={k} label={`${KIND_LABEL[kind]} blocked`} side="bottom" align="end" items={[{ label: `Always allow ${KIND_LABEL[kind].toLowerCase()} on this site`, onSelect: () => set('allow') }, { label: t('Keep blocking'), checked: true, onSelect: () => {} }, { label: t('Ask again'), onSelect: () => set('ask') }]}>
        {(p) => <Button {...p} variant="ghost" size="sm" className="wtb-blocked" icon={ICON[kind]} aria-label={`${KIND_LABEL[kind]} is blocked on this site`} tip={`${KIND_LABEL[kind]} is blocked on this site`} />}
      </MenuTrigger>
    )
  })}</>
}
