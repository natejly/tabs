import { useEffect, useState, type ReactNode } from 'react'
import { ContextMenu, Tooltip } from '../../ui'
import { openItem } from '../../lib/stage'
import { currentSessionId } from '../claude-code/sessions/actions'
import { showToast } from '../../lib/toast'
import { pullsApi, pullsLinkApi } from './api'
import { Badges } from './Badges'
import type { Row } from './model'
import { t } from '../../../../shared/i18n'

export const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/
const cache = new Map<string, Row | null>()

/** The hover card of a pull request link: title, repo, state, checks and review state, read when it opens. */
function Preview({ url }: { url: string }) {
  const [r, setR] = useState<Row | null | undefined>(cache.get(url))
  useEffect(() => { if (!cache.has(url)) void pullsApi.preview(url).then((x) => { cache.set(url, x); setR(x) }).catch(() => { cache.set(url, null); setR(null) }) }, [url])
  const short = url.replace('https://github.com/', '').replace('/pull/', ' #')
  if (r === undefined) return <span>{short}</span>
  if (r === null) return <span>{t('{short} (could not be read: needs gh signed in)', { short })}</span>
  return <span className="pr-hover"><strong>{r.title}</strong><span className="pr-meta">{t('{repo} #{number} by {author}', { repo: r.repo, number: r.number, author: r.author })}</span><span><Badges r={r} /></span></span>
}

/** A GitHub pull request link in chat: hover card, opens on the Pull requests page (Cmd/Ctrl-click: the browser), and a menu to link it to or unlink it from the open coding session. */
export function PrLink({ href, children, sessionId, linked, botId }: { href: string; children?: ReactNode; sessionId?: string; linked?: boolean; botId?: string }) {
  const [menu, setMenu] = useState<{ x: number; y: number; sid?: string } | null>(null)
  const [isLinked, setLinked] = useState(!!linked)
  // The session to link to: the one the text is in, else the coding session in front (a pull request in a Bot's chat). Whether it is linked already is read when the menu opens.
  const openMenu = (x: number, y: number) => {
    const sid = sessionId ?? currentSessionId() ?? undefined
    setMenu({ x, y, sid })
    if (sid) void pullsLinkApi.isLinked(sid, href).then(setLinked).catch(() => undefined)
  }
  const fail = (what: string) => () => showToast(`Could not ${what} the pull request`)
  const open = () => openItem({ kind: 'pulls', ref: href, botId: botId ?? '', title: href.replace('https://github.com/', '').replace('/pull/', ' #') }, { beside: true })
  return (
    <>
      <Tooltip card side="top" delay={500} label={<Preview url={href} />}>
        <a className="pr-link" href={href} onContextMenu={(e) => { e.preventDefault(); openMenu(e.clientX, e.clientY) }}
          onClick={(e) => { e.preventDefault(); if (e.metaKey || e.ctrlKey) void window.desktop.openExternal(href).catch(() => {}); else open() }}>{children ?? href}</a>
      </Tooltip>
      {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: t('Open pull request'), icon: 'branch', onSelect: open },
        { label: t('Open in browser'), onSelect: () => void window.desktop.openExternal(href).catch(() => {}) },
        { label: t('Copy link'), icon: 'copy', onSelect: () => void navigator.clipboard.writeText(href).catch(() => {}) },
        ...(menu.sid ? [isLinked
          ? { label: t('Unlink from this session'), onSelect: () => void pullsLinkApi.unlink(menu.sid!, href).then(() => setLinked(false)).catch(fail('unlink')) }
          : { label: t('Link to this session'), onSelect: () => void pullsLinkApi.link(menu.sid!, href).then(() => setLinked(true)).catch(fail('link')) }] : []),
      ]} />}
    </>
  )
}
