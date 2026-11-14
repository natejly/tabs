import { useEffect, useRef } from 'react'
import { addrParts } from '../lib/browserTab'
import { useBrowserFeed } from '../lib/browserFeed'
import { botStyleOf } from '../lib/botColor'
import { browserWho } from '../lib/webTab'
import { setBotWebHeld, setBotWebSlot } from '../lib/botWeb'
import { type TabViewProps } from '../lib/tabKinds'
import { useApp } from '../context'
import { Icon } from './icons'
import './botweb.css'

/**
 * `botweb` tab: a page the Bot opened, as a real tab (the webview is mounted by BotWebHost and drawn over this tab's stage). The Bot drives it; the banner
 * says so and the page is view-only. Take over holds the Bot (the server's hold: its next action returns "the owner is using the browser") and the page takes
 * the owner's own mouse and keys; Take back releases it. Closing the tab ends the page, and a take-over made here ends with it (server side).
 */
export function BotWebTab({ tab }: TabViewProps) {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === tab.botId)
  const name = bot?.name ?? 'The Bot'
  const { state, live, send } = useBrowserFeed(tab.botId, true)
  const stage = useRef<HTMLDivElement>(null)
  const held = !!state?.held
  useEffect(() => { setBotWebSlot(tab.ref, stage.current); return () => setBotWebSlot(tab.ref, null) }, [tab.ref])
  useEffect(() => { setBotWebHeld(tab.ref, held); return () => setBotWebHeld(tab.ref, false) }, [tab.ref, held])
  const a = addrParts(state?.url ?? '')
  const text = held ? `You are driving. ${name} is paused.` : state?.handoff ? `${name} needs you here. Take over, then take back.` : `${name} is driving this tab`
  return (
    <div className="wb-item bw bot-scope" style={botStyleOf(bot)} data-held={held ? '' : undefined}>
      <div className={`bw-bar${held ? ' you' : ''}`} role="status">
        {!held && !state?.handoff && <span className="bw-pulse" aria-hidden="true" />}
        <span>{text}</span>
        <span className="bw-who" title={browserWho('bot', name)}>{browserWho('bot', name)}</span>
        <span className="bw-site truncate" title={state?.url}>{state?.url ? <><strong>{a.host}</strong>{a.rest}</> : ''}</span>
        <button type="button" className={`bw-btn${held ? '' : ' primary'}`} disabled={!live} onClick={() => send({ t: 'control', on: !held })}>
          <Icon name="globe" size={13} />{held ? 'Take back' : 'Take over'}
        </button>
      </div>
      <div ref={stage} className="bw-stage" aria-label={held ? 'Page: you are driving' : 'Page: view only'} />
    </div>
  )
}
