import type { CodeCaps, CodeSession, CodeSetup } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { api, errText } from '../../../api'
import { useLiveStatus } from '../../../lib/useLiveStatus'
import { PlanBars } from '../../../components/PlanBars'
import { claudeUsageBars } from '../../claude-plan/state'
import { Icon, type IconName } from '../../../components/icons'
import { Button, Skeleton } from '../../../ui'
import { tabApi } from './api'
import { ContextBreakdown } from '../../../components/ContextBar'
import { usd } from '../text'
import { ccModeLabel, ccModeOf, ccWords, ctxLine, isClaude, useCaps } from './claude'
import { visible } from './clean'
import { t } from '../../../../../shared/i18n'

const base = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p

/** A row that opens a plain list under it (tools, commands, agents...). Nothing when the list is empty. */
function Expand({ icon, label, items, testid }: { icon: IconName; label: string; items: ReactNode[]; testid?: string }) {
  const [open, setOpen] = useState(false)
  if (!items.length) return null
  return (
    <>
      <Button variant="ghost" className="dp-row" aria-expanded={open} data-testid={testid} onClick={() => setOpen(!open)}><Icon name={icon} /><span className="dp-label truncate">{label}</span><span className="dp-count tnum">{items.length}</span><span className="dp-trail"><Icon name={open ? 'chevronUp' : 'chevronDown'} /></span></Button>
      {open && <ul className="dp-list">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>}
    </>
  )
}
const Fact = ({ icon, label, value, testid }: { icon: IconName; label: string; value: ReactNode; testid?: string }) => <div className="dp-row static" data-testid={testid}><Icon name={icon} /><span className="dp-label truncate">{label}</span><span className="dp-count truncate">{value}</span></div>

/** What the session runs with and what Claude Code reports: mode, options, version, style, tools, MCP servers, commands, agents, skills, plugins. */
export function CcFacts({ s, caps }: { s: Pick<CodeSession, 'ccMode' | 'cc'>; caps: CodeCaps | null | undefined }) {
  const words = ccWords(s.cc)
  return (
    <div className="dp-cc" data-testid="dp-cc-facts">
      <Fact icon="asterisk" label={t('Mode')} value={ccModeLabel(ccModeOf(s))} testid="dp-cc-mode" />
      {words.length > 0 && <p className="dp-note" data-testid="dp-cc-opts">{words.join(' · ')}</p>}
      {caps === undefined && <div className="dp-loading" role="status" aria-label={t('Loading what Claude Code reports')}><Skeleton lines={2} /></div>}
      {caps?.version && <Fact icon="info" label={t('Version')} value={caps.version} />}
      {(s.cc?.outputStyle ?? caps?.outputStyle) && <Fact icon="edit" label={t('Output style')} value={s.cc?.outputStyle ?? caps?.outputStyle} />}
      <Expand icon="tool" label={t('Tools')} items={(caps?.tools ?? []).map((x) => <span className="tl-mono">{x}</span>)} testid="dp-cc-tools" />
      <Expand icon="apps" label={t('MCP servers')} items={(caps?.mcp ?? []).map((m) => <><span className="truncate">{m.name}</span> <span className={`dp-cc-st ${m.status}`}>{m.status}{m.tools !== undefined ? ` · ${m.tools} tools` : ''}</span>{m.error && <span className="dp-cc-err"> {visible(m.error)}</span>}</>)} testid="dp-cc-mcp" />
      <Expand icon="terminal" label={t('Slash commands')} items={(caps?.commands ?? []).map((c) => <><span className="tl-mono">/{c.name}</span>{c.description && <span className="dp-cc-desc"> {visible(c.description)}</span>}</>)} />
      <Expand icon="bot" label={t('Agents')} items={(caps?.agents ?? []).map((a) => <><span>{a.name}</span>{a.description && <span className="dp-cc-desc"> {visible(a.description)}</span>}</>)} />
      <Expand icon="sparkle" label={t('Skills')} items={(caps?.skills ?? []).map((x) => <span>{x}</span>)} />
      <Expand icon="cube" label={t('Plugins')} items={(caps?.plugins ?? []).map((p) => <><span>{p.name}</span>{p.version && <span className="dp-cc-desc"> {p.version}</span>}</>)} />
    </div>
  )
}

/** One memory file (CLAUDE.md): Edit opens it inline, loaded from and saved to the session's own route. */
function MemoryRow({ id, m }: { id: string; m: CodeSetup['memory'][number] }) {
  const [text, setText] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const edit = async () => { setBusy(true); setNote(null); try { setText((await tabApi.memory(id, m.path)).text) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(false) } }
  const save = async () => { if (text === null) return; setBusy(true); setNote(null); try { await tabApi.saveMemory(id, m.path, text); setText(null); setNote({ ok: true, text: 'Saved.' }) } catch (e) { setNote({ ok: false, text: errText(e) }) } finally { setBusy(false) } }
  return (
    <li data-testid="dp-cc-memory">
      <div className="dp-split">
        <span className="dp-row static"><Icon name="file" /><span className="dp-label truncate">{m.scope} · {base(m.path)}</span>{!m.exists && <span className="dp-count">{t('none yet')}</span>}</span>
        {m.editable && text === null && <Button variant="ghost" className="dp-chev" icon="edit" aria-label={`Edit ${m.scope} memory`} tip={m.path} disabled={busy} onClick={() => void edit()} />}
      </div>
      {text !== null && (
        <div className="dp-mem">
          <textarea className="gx-field" rows={8} aria-label={`${m.scope} memory, ${m.path}`} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="dp-mem-actions"><Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>{t('Save')}</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => setText(null)}>{t('Cancel')}</Button></div>
        </div>
      )}
      {note && <p className={`dp-note${note.ok ? '' : ' bad'}`} role="status">{note.text}</p>}
    </li>
  )
}

/** The Claude Code setup the session runs with: memory files (editable), hooks, permission rules, agents. */
export function SetupView({ id, setup }: { id: string; setup: CodeSetup }) {
  return (
    <div className="dp-cc-setup" data-testid="dp-cc-setup">
      <h4 className="dp-sub">{t('Setup')}</h4>
      {setup.memory.length > 0 && <ul className="dp-helpers">{setup.memory.map((m) => <MemoryRow key={m.path} id={id} m={m} />)}</ul>}
      <Expand icon="activity" label={t('Hooks')} items={setup.hooks.map((h) => <><span>{h.event}{h.matcher ? ` (${h.matcher})` : ''}</span> <span className="tl-mono dp-cc-desc">{visible(h.command)}</span> <span className="dp-cc-desc">{h.scope}</span></>)} testid="dp-cc-hooks" />
      <Expand icon="lock" label={t('Permission rules')} items={setup.rules.map((r) => <><span className={`dp-cc-st ${r.kind}`}>{r.kind}</span> <span className="tl-mono">{visible(r.rule)}</span> <span className="dp-cc-desc">{r.scope}</span></>)} testid="dp-cc-rules" />
      <Expand icon="bot" label={t('Agents')} items={setup.agents.map((a) => <><span>{a.name}</span> <span className="dp-cc-desc">{a.scope}{a.description ? ` · ${visible(a.description)}` : ''}</span></>)} />
    </div>
  )
}

/** Claude Code's debug log (a session started with debug on), read when opened. */
function DebugLog({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { if (!open) return; let dead = false; setText(null); void tabApi.debugLog(id).then((r) => { if (!dead) setText(r.text || 'Nothing logged yet.') }, (e) => { if (!dead) setText(errText(e)) }); return () => { dead = true } }, [open, id])
  return (
    <>
      <Button variant="ghost" className="dp-row" aria-expanded={open} data-testid="dp-cc-debug" onClick={() => setOpen(!open)}><Icon name="code" /><span className="dp-label">{t('Debug log')}</span><span className="dp-trail"><Icon name={open ? 'chevronUp' : 'chevronDown'} /></span></Button>
      {open && <pre className="dp-log" tabIndex={0}>{text === null ? t('Loading…') : visible(text)}</pre>}
    </>
  )
}

/** Context window, session cost, tokens and plan limit. The breakdown is Claude Code's own `/context` count; without it only the total shows. */
export function CcUsage({ s }: { s: Pick<CodeSession, 'costUsd' | 'tokens' | 'context' | 'rateLimit'> }) {
  const c = s.context
  // re-read when a turn lands (cost and tokens move) or the session's own limit notice changes, and on a timer between
  const plan = useLiveStatus(api.claudePlan, [s.rateLimit?.status, s.rateLimit?.utilization, s.costUsd, s.tokens?.output])
  const bars = claudeUsageBars(plan, s.rateLimit)
  if (!c && !bars.length && !(s.costUsd > 0)) return null
  const pct = c ? Math.min(100, Math.round(c.pct)) : 0
  return (
    <section className="dp-sec" aria-labelledby="dp-h-usage" data-testid="dp-usage">
      <div className="dp-head"><h3 id="dp-h-usage">{t('Usage')}</h3></div>
      <div className="dp-usage">
        {c && (
          <div data-testid="dp-usage-context">
            <div className="dp-usage-line"><span>{t('Context')}</span><span className="tnum">{ctxLine(c)}</span></div>
            <div className={`ctx-track dp-usage-bar${pct >= 80 ? ' warn' : ''}`} role="progressbar" aria-label={t('Context used')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><span style={{ width: `${pct}%` }} /></div>
            {c.breakdown?.length ? <ContextBreakdown breakdown={c.breakdown} total={Math.max(c.tokens, c.breakdown.reduce((a, b) => a + b.tokens, 0), 1)} /> : null}
          </div>
        )}
        {s.costUsd > 0 && <div className="dp-usage-line" data-testid="dp-usage-cost"><span>{t('Cost')}</span><span className="tnum">{usd(s.costUsd)}</span></div>}
        <PlanBars windows={bars} detailed />
      </div>
    </section>
  )
}

const MORE_KEY = 'boathouse.ccDetailsMore'
const readMore = (): boolean => { try { return localStorage.getItem(MORE_KEY) === '1' } catch { return false } }

/** The Details panel's collapsed "More": rarely used rows (`extra`) and, for Claude Code, what it reports (mode, tools, commands...), setup and hooks. Read once opened. */
export function CcDetails({ s, extra }: { s: CodeSession; extra?: ReactNode }) {
  const [open, setOpen] = useState(readMore)
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem(MORE_KEY, v ? '1' : '0') } catch { /* private mode */ } }
  return (
    <section className="dp-sec" aria-label={t('More')} data-testid="dp-cc">
      <Button variant="ghost" className="dp-row" aria-expanded={open} aria-controls="dp-more-body" data-testid="dp-more" onClick={toggle}><Icon name="settings" /><span className="dp-label">{t('More')}</span><span className="dp-trail"><Icon name={open ? 'chevronUp' : 'chevronDown'} /></span></Button>
      {open && <div id="dp-more-body">{extra}{isClaude(s) && <CcMore s={s} />}</div>}
    </section>
  )
}

function CcMore({ s }: { s: CodeSession }) {
  const caps = useCaps(s, true)
  const [setup, setSetup] = useState<CodeSetup | null>(null)
  useEffect(() => { let dead = false; void tabApi.setup(s.id).then((r) => { if (!dead) setSetup(r) }, () => { if (!dead) setSetup(null) }); return () => { dead = true } }, [s.id])
  return (
    <>
      <CcFacts s={s} caps={caps} />
      {setup && <SetupView id={s.id} setup={setup} />}
      {s.cc?.debug && <DebugLog id={s.id} />}
    </>
  )
}
