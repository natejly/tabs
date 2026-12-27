import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StaticAppProvider } from '../context'
import { api } from '../api'
import { botStyle } from '../lib/botColor'
import { themeVars } from '../lib/appearance'
import { summarizeTools } from '../lib/groupEntries'
import { THEME_IDS, themeById, type ThemeId } from '@boathouse/protocol'
import { Button } from '../ui'
import { ChatEntries, staticChatEntries } from './entries/reactions'
import { EntryView } from './entries/EntryView'
import { ToolGroup } from './entries/ToolGroup'
import { ApprovalPlaceholder } from './entries/ApprovalCard'
import { BubbleWrap } from './entries/BubbleWrap'
import { SteerDock } from './SteerPlan'
import { Presence } from './Presence'
import { BackgroundWork } from './BackgroundWork'
import { StatusIndicator, TypingIndicator } from './TypingIndicator'
import * as fx from './chatStateFixtures'
import { SAMPLE_BOT } from '../lib/artColors'
import './chatStatesGallery.css'

type Theme = ThemeId

/** Sets the theme the way the app does (data-theme + token vars on <html>) but never writes the look cache, so leaving the page restores the owner's theme. */
function useTheme(): [Theme, (t: Theme) => void] {
  const root = document.documentElement
  const [theme, set] = useState<Theme>(() => (root.dataset.themeId && THEME_IDS.includes(root.dataset.themeId as ThemeId) ? (root.dataset.themeId as ThemeId) : root.dataset.theme === 'light' ? 'light' : 'dark'))
  const saved = useRef({ theme: root.dataset.theme, id: root.dataset.themeId, style: root.getAttribute('style') })
  useEffect(() => {
    const def = themeById(theme)
    root.dataset.theme = def.base; root.dataset.themeId = def.id
    for (const [k, v] of Object.entries(themeVars(def))) root.style.setProperty(k, v)
  }, [theme, root])
  useEffect(() => () => {
    const s = saved.current
    if (s.theme) root.dataset.theme = s.theme; else delete root.dataset.theme
    if (s.id) root.dataset.themeId = s.id; else delete root.dataset.themeId
    if (s.style) root.setAttribute('style', s.style); else root.removeAttribute('style')
  }, [root])
  return [theme, set]
}

/** Every api call becomes a logged no-op while the page is open (components call `api` directly). Patched during render so children's first effects see it; restored on unmount. */
function useStubApi(log: (s: string) => void): void {
  const orig = useRef<Record<string, unknown> | null>(null)
  if (!orig.current) {
    const a = api as unknown as Record<string, unknown>
    orig.current = { ...a }
    for (const k of Object.keys(a)) if (typeof a[k] === 'function') a[k] = (...args: unknown[]) => { log(`${k}(${args.filter((x) => typeof x === 'string').join(', ')})`); return Promise.resolve(undefined) }
  }
  useEffect(() => () => { Object.assign(api, orig.current) }, [])
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-state={id} aria-labelledby={`cs-h-${id}`} className="cs-section">
      <h2 id={`cs-h-${id}`}>{title}</h2>
      {children}
    </section>
  )
}

/** The chat column: the real transcript classes, so bubbles, spacing and max widths match the app. */
function Col({ children }: { children: ReactNode }) {
  return <div className="transcript bubbles cs-t"><div className="transcript-col">{children}</div></div>
}

const msg = (e: ReturnType<typeof fx.userMsg>, side: 'user' | 'agent') => (
  <BubbleWrap key={e.entryId} side={side} tail><div className={e.body.kind === 'user_message' ? undefined : 'bot-item'}><EntryView entry={e} showAuthor={false} /></div></BubbleWrap>
)
const item = (e: ReturnType<typeof fx.userMsg>) => <div key={e.entryId} className="bot-item"><EntryView entry={e} showAuthor={false} /></div>
const group = (entries: ReturnType<typeof fx.userMsg>[]) => <div className="bot-item"><ToolGroup entries={entries} summary={summarizeTools(entries)} /></div>

/** The plan dock for one fixture. `expand` clicks the bar once mounted; `replay` remounts so the dock's timed "Done" line can be seen again. */
function Dock({ plan, expand, finish }: { plan: (typeof fx.plans)[keyof typeof fx.plans]; expand?: boolean; finish?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const [run, setRun] = useState(0)
  const [phase, setPhase] = useState<'open' | 'end'>(finish ? 'open' : 'end')
  // The dock shows "Done" only on the open -> finished transition, so mount it open and finish it a beat later.
  useEffect(() => { if (!finish) return; setPhase('open'); const t = setTimeout(() => setPhase('end'), 60); return () => clearTimeout(t) }, [finish, run])
  useEffect(() => { if (expand) ref.current?.querySelector<HTMLButtonElement>('.sp-bar')?.click() }, [expand, run])
  const todos = phase === 'open' && finish ? plan.todos.map((t, i, a) => (i === a.length - 1 ? { ...t, status: 'in_progress' as const } : t)) : plan.todos
  const entries = [fx.planEntry(todos, plan.stopped), ...(plan.approval ? [fx.pendingApprovalEntry] : [])]
  return (
    <>
      <div ref={ref} className="cs-dock"><SteerDock key={run} agentId={fx.BOT_ID} entries={entries} sessionId="s1" busy={phase === 'open' ? true : plan.busy} /></div>
      {finish && <Button className="cs-replay" size="sm" onClick={() => setRun((n) => n + 1)}>Replay</Button>}
    </>
  )
}

/** `#chat-states` dev gallery: every chat state from static fixtures through the real components, light and dark. Reached only by hash; no server. */
export function ChatStatesGallery() {
  const [theme, setTheme] = useTheme()
  const [last, setLast] = useState('none')
  useStubApi(setLast)
  const [reduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  // devMode on: tool rows, thinking and the streaming caret are Dev-mode surfaces.
  const app = useMemo(() => ({
    agents: [fx.BOT], selected: fx.BOT, selectedId: fx.BOT_ID, devMode: true, tasks: [], activity: {}, offline: false, eventAt: () => undefined,
    crews: { crews: [], layout: { order: [], folders: [] } }, exchanges: {}, settings: {},
  }), [])
  const all = useMemo(() => [...Object.values(fx.messages).flat(), ...Object.values(fx.approvals)], [])
  const allStore = useMemo(() => staticChatEntries(all), [all])
  return (
    <StaticAppProvider value={app}>
      <ChatEntries.Provider value={allStore}>
        <div className="cs-page chat bot-scope" id="chat-states" style={botStyle(fx.BOT.color)}>
          <header className="cs-bar">
            <h1>Chat states</h1>
            <Button size="sm" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>Light</Button>
            <Button size="sm" aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</Button>
            <Button size="sm" aria-pressed={theme === 'midnight'} onClick={() => setTheme('midnight')}>Midnight</Button>
            <span className="grow" />
            <p className="cs-note">Animation follows your system reduced-motion setting ({reduced ? 'reduce is on' : 'reduce is off'}); this page adds no override.</p>
            <p className="cs-note" role="status" data-testid="last-action">Last action: {last}</p>
          </header>
          <main className="cs-main">
            <Section id="message-user" title="User message"><Col>{msg(fx.messages.user[0]!, 'user')}</Col></Section>
            <Section id="message-assistant" title="Assistant message"><Col>{msg(fx.messages.assistant[0]!, 'agent')}</Col></Section>
            <Section id="message-assistant-long" title="Assistant message, long Markdown with code and table"><Col>{msg(fx.messages.long[0]!, 'agent')}</Col></Section>
            <Section id="message-assistant-streaming" title="Assistant message, streaming (caret on)"><Col>{msg(fx.messages.streaming[0]!, 'agent')}</Col></Section>

            <Section id="thinking-streaming" title="Thinking, streaming"><Col>{item(fx.thinking.streaming)}</Col></Section>
            <Section id="thinking-done" title="Thinking, done"><Col>{item(fx.thinking.done)}</Col></Section>

            <Section id="tool-group-running" title="Tool group, running"><Col>{group(fx.tools.running)}</Col></Section>
            <Section id="tool-group-done" title="Tool group, all done"><Col>{group(fx.tools.done)}</Col></Section>
            <Section id="tool-group-failed" title="Tool group, one failed"><Col>{group(fx.tools.failed)}</Col></Section>
            <Section id="tool-card-long-command" title="Single tool card, long command"><Col>{group(fx.tools.single)}</Col></Section>


            <Section id="tool-group-failed-many" title="Tool group, two failed"><Col>{group(fx.tools.failedMany)}</Col></Section>
            <Section id="tool-group-red-bot" title="Red Bot: done group, then a failed group (the dots differ)">
              <div className="bot-scope" style={botStyle(SAMPLE_BOT)}><Col>{group(fx.tools.done)}{group(fx.tools.failed)}</Col></div>
            </Section>

            <Section id="approval-pending" title="Approval, pending"><Col>{item(fx.approvals.pending)}</Col></Section>
            <Section id="approval-approved" title="Approval, approved"><Col>{item(fx.approvals.approved)}</Col></Section>
            <Section id="approval-denied" title="Approval, denied"><Col>{item(fx.approvals.denied)}</Col></Section>
            <Section id="approval-expired" title="Approval, expired"><Col>{item(fx.approvals.expired)}</Col></Section>

            <Section id="approval-browser-named" title="Approval, approved browser click (server form)"><Col>{item(fx.approvals.browserNamed)}</Col></Section>
            <Section id="approval-browser-legacy" title="Approval, approved browser click (saved row with a ref)"><Col>{item(fx.approvals.browserLegacy)}</Col></Section>
            <Section id="approval-browser-legacy-chrome" title="Approval, approved Chrome click (saved row with a bare number ref)"><Col>{item(fx.approvals.browserLegacyChrome)}</Col></Section>
            <Section id="approval-placeholder" title="Approval, placeholder while the card loads"><Col><ApprovalPlaceholder /></Col></Section>
            <Section id="approval-placeholder-resolved" title="Approval, placeholder (resolved one-liner)"><Col><ApprovalPlaceholder resolved /></Col></Section>
            <Section id="approval-browser" title="Approval, browser step"><Col>{item(fx.approvals.browser)}</Col></Section>

            <Section id="plan-record" title="Plan card in the transcript"><Col>{item(fx.planEntry(fx.plans.expanded.todos))}</Col></Section>
            <Section id="dock-collapsed" title="Todo dock, collapsed"><Dock plan={fx.plans.collapsed} /></Section>
            <Section id="dock-expanded" title="Todo dock, expanded"><Dock plan={fx.plans.expanded} expand /></Section>
            <Section id="dock-running" title="Todo dock, running (first step)"><Dock plan={{ ...fx.plans.running, todos: fx.plans.running.todos.map((t, i) => (i === 0 ? { ...t, status: 'in_progress' as const } : { ...t, status: 'pending' as const })) }} /></Section>
            <Section id="dock-done" title="Todo dock, done (shows for 4 seconds)"><Dock plan={fx.plans.done} finish /></Section>
            <Section id="dock-needs-you" title="Todo dock, needs you"><Dock plan={fx.plans.needs} /></Section>
            <Section id="dock-stopped" title="Todo dock, stopped"><Dock plan={fx.plans.stopped} /></Section>

            <Section id="status-thinking" title="Bot status, thinking"><Col><StatusIndicator agent={{ ...fx.BOT, status: 'thinking' }} /></Col></Section>
            <Section id="status-working" title="Bot status, working (shimmer)"><Col><StatusIndicator agent={fx.BOT} activity="Running a command" /></Col></Section>
            <Section id="status-typing" title="Bot status, typing"><Col><TypingIndicator agent={fx.BOT} /></Col></Section>
            <Section id="status-presence" title="Bot presence (Dev mode), working"><Col><Presence agent={fx.BOT} turnStart={fx.NOW - 20_000} entryAt={fx.NOW} /></Col></Section>
            <Section id="status-watching" title="Bot presence, watching a coding session (no shimmer, eyes scan)"><Col><Presence agent={{ ...fx.BOT, status: 'working', watching: 'Watching Fix login' }} turnStart={fx.NOW - 20_000} entryAt={fx.NOW} /></Col></Section>
            <Section id="background-work" title="Background work, above the message box (chat or coding session)"><Col><BackgroundWork items={fx.background} onStop={() => Promise.resolve()} onOpen={() => {}} /></Col></Section>
            <Section id="status-idle" title="Bot status, idle"><Col><Presence agent={{ ...fx.BOT, status: 'idle' }} /><p className="hint">Idle: no status row is drawn.</p></Col></Section>

            <Section id="card-digest" title="Digest card"><Col>{item(fx.delivered.digest)}</Col></Section>
            <Section id="card-suggestion" title="Suggestion card"><Col>{item(fx.delivered.suggestion)}</Col></Section>
          </main>
        </div>
      </ChatEntries.Provider>
    </StaticAppProvider>
  )
}
