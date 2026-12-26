import { PreviewCard } from '../PreviewCard'
import { tMsg } from '../../lib/msgText'
import { rich } from '../../lib/i18nRich'
import { ProviderLogo } from '../ProviderLogo'
import { NEEDS_UNATTENDED_MODEL, type Entry, type ManifestItem, type PayReason, type TurnStats } from '@boathouse/protocol'
import { BackgroundModelFix } from '../BackgroundModelFix'
import { type ReactNode, memo, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../api'
import { reportChatError } from '../../lib/bus'
import { backgroundClick } from '../../lib/openClick'
import { answerText, showsQuote } from '../../lib/replies'
import { notifyError, useApp } from '../../context'
import { editQueued } from '../../lib/queuedEdit'
import { botStyleOf } from '../../lib/botColor'
import { BotCrewmate } from '../crewmate/BotCrewmate'
import { clipLong } from '../../lib/clipLong'
import { isQueuedSend, isWaitingSend, sendChipText, useSendMode } from '../../lib/sendState'
import { pendingActions, pendingOf, usePending } from '../../lib/pendingSends'
import { markSentNow, newestSeq, sentNowJustPressed, unmarkSentNow } from '../../lib/sentNow'
import { ChatEntries, QuoteLine, useChatSelect, ReactionBar, ReactionPills } from './reactions'
import { targetOf } from '../../lib/ctxpanel'
import { formatRelative, formatShort } from '../../lib/format'
import { artifactHistory } from '../../lib/artifactCards'
import { displayName, fmtSize, kindOfName } from '../../lib/uploads'
import { docCard } from '../../lib/thumb'
import { PageChip } from '../PageChip'
import { openWebTab } from '../../lib/webTab'
import { AttachmentThumb, FileThumb } from '../FileThumb'
import { DocCard } from '../../plugins/docs/DocCard'
import { ChangesMenu } from '../../plugins/docs/DiffLines'
import { openEventLine } from '../../lib/eventline'
import { costLabel, decisionWidget, errorView, formatMs, isFinishedLine, noticeBlock, replyText, sessionNoticeTitle, retryText, routineMeta, thinkingView, tokenParts } from '../../lib/visibility'
import { Avatar, useNow, Button, PopoverTrigger } from '../../ui'
import { Icon } from '../icons'
import { Markdown } from '../Markdown'
import { Collapse } from './Collapse'
import { canRetry } from '../Workers'
import { ApprovalCard } from './ApprovalCard'
import { BotToolCard } from './BotCards'
import { botToolKind, plain } from '../../lib/exchanges'
import type { WithNested } from '../../lib/groupEntries'
import { MentionText, useMentionNames } from './MentionText'
import { DigestCard } from './DigestCard'
import { OutboxCard } from './OutboxCard'
import { SuggestionCard } from './SuggestionCard'
import { CanvasCard } from '../../plugins/canvas/CanvasCard'
import { FileMenu, useLiveFile } from '../FileMenu'
import { UiCard } from '../../plugins/genui/UiCard'
import { ProactiveBadge } from './ProactiveBadge'
import { ToolCard } from './ToolCard'
import { WidgetCard } from './WidgetCard'
import { entryRows } from '../../plugins/rows'
import { msgTime } from '../../lib/msgTime'
import { PlanRecord } from '../SteerPlan'
import { MessageThumbs } from './MessageThumbs'
import { clock } from '../../lib/timeFormat'
import { t } from '../../../../shared/i18n'
import { t as tr } from '../../../../shared/i18n'

const SYSTEM_LINE = { routine: 'Routine fired', heartbeat: 'Heartbeat check-in', task: 'Task update' } as const

const LONG = 12

/** Small subtle label above a routine message ("⏰ Reminder"); the time is its tooltip. */
function MsgTag({ tag, at }: { tag: string; at: number }) {
  const clock = tag.startsWith('⏰') // stored tags carry the alarm emoji; the app draws its own clock icon instead (docs/ui-rules.md: no emoji ornamentation)
  return <div className="msg-tag" title={msgTime(at)}>{clock && <Icon name="clock" size={12} />}{clock ? tag.replace(/^⏰\s*/, '') : tag}</div>
}

/** Dev mode only: one collapsed row for the routine plumbing (source, Held, Watch finished) with the reason on hover. */
function MetaRow({ meta }: { meta: { text: string; why?: string } }) {
  return <div className="meta-row hint" title={meta.why}>{meta.text}</div>
}

/** A finished subagent's report: readable, not muted; long ones collapse behind Show more. */
function SubagentResult({ title, result }: { title: string; result: string }) {
  const [open, setOpen] = useState(false)
  const lines = result.split('\n'), long = lines.length > LONG
  return (
    <div className="subagent-result">
      <div className="subagent-head">{rich('Helper finished · <b>{title}</b>', { b: (c) => <strong>{c}</strong> }, { title })}</div>
      <Markdown text={long && !open ? lines.slice(0, LONG).join('\n') + '\n\n…' : result} />
      {long && <Button type="button" onClick={() => setOpen((v) => !v)} variant="ghost" size="sm">{open ? t('Show less') : t('Show more')}</Button>}
    </div>
  )
}

/** One-tap Retry for a job that failed on a config error; the owner decides, never automatic. */
function RetryTask({ id }: { id: string }) {
  const { tasks } = useApp()
  const t = tasks.find((x) => x.id === id)
  if (!t || !canRetry(t)) return null
  return <Button type="button" onClick={() => { api.retryTask(id).catch(notifyError) }} size="sm">{tr('Retry')}</Button>
}

export function Thinking({ summary, streaming, ms }: { summary: string; streaming: boolean; ms?: number }) {
  const [open, setOpen] = useState(false)
  const bodyId = useId()
  const v = thinkingView(summary, streaming, ms)
  return (
    <div className="thinking-row">
      <button type="button" className="thinking-head" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((x) => !x)} disabled={!v.expandable}>
        <span className={`chev${open ? ' open' : ''}`}><Icon name="chevron" size={11} /></span>
        <span key={v.label} className={`thinking-label${streaming ? ' shimmer' : ' status-flip'}`}>{v.label}</span>
        {!open && v.preview && <span className="thinking-preview truncate">{v.preview}</span>}
      </button>
      <Collapse open={open && v.expandable} lazy id={bodyId}><div className="thinking-body pre-wrap">{summary}</div></Collapse>
    </div>
  )
}

function ArtifactCard({ entry, body: b }: { entry: Entry; body: Extract<Entry['body'], { kind: 'artifact' }> }) {
  const { openInLibrary, settings } = useApp()
  const now = useNow(60_000)
  const histKey = useChatSelect((entries) => JSON.stringify(artifactHistory(entries, b.type, b.id)))
  const hist = useMemo(() => JSON.parse(histKey) as ReturnType<typeof artifactHistory>, [histKey])
  const [flash, setFlash] = useState(false)
  const seen = useRef(b.version)
  useEffect(() => {
    if (seen.current === b.version) return
    seen.current = b.version
    setFlash(true)
    const t = setTimeout(() => setFlash(false), 1200)
    return () => clearTimeout(t)
  }, [b.version])
  /** The only way a chat card opens an artifact; `version` picks an older canvas version. */
  const openArtifact = (version?: number, background?: boolean) => openInLibrary({ type: b.type, id: b.id, title: b.title, ...(version ? { version } : {}) }, entry.agentId, background ? { focus: false } : undefined)
  if (b.type === 'ui') return <UiCard agentId={entry.agentId} id={b.id} title={b.title} version={b.version} />
  const versions = hist.length > 1 && (
    <PopoverTrigger label={t('Version history')} align="start" content={(close) => (
      <ul className="version-list">
        {[...hist].reverse().map((v, i) => (
          <li key={i}>
            {b.type === 'canvas' && v.version
              ? <button type="button" className="link-btn" onClick={() => { close(); openArtifact(v.version) }}>v{v.version}</button>
              : <span>{v.version ? `v${v.version}` : t('Earlier')}</span>}
            <span className="hint"> · {formatRelative(v.at, now)}</span>
          </li>
        ))}
      </ul>
    )}>{(p) => <Button {...p} variant="ghost" size="sm" aria-label={t('Version history')}>{t('History')}</Button>}</PopoverTrigger>
  )
  const changes = settings.docDiffs !== false && (b.type === 'file' || b.type === 'canvas') && (b.version ?? 0) > 1 && <ChangesMenu kind={b.type} id={b.id} version={b.version!} onAll={() => openArtifact(b.type === 'canvas' ? b.version : undefined)} />
  const hist2 = changes || versions ? <>{changes}{versions}</> : undefined
  if (b.type === 'canvas') return <CanvasCard id={b.id} title={b.title} version={b.version} agentId={entry.agentId} onOpen={(bg) => openArtifact(b.version, bg)} history={hist2} />
  return <FileCard entry={entry} body={b} now={now} flash={flash} history={changes || undefined} onOpen={(bg) => openArtifact(undefined, bg)} />
}

function FileCard({ entry, body: b, now, flash, history, onOpen }: { entry: Entry; body: Extract<Entry['body'], { kind: 'artifact' }>; now: number; flash: boolean; history?: ReactNode; onOpen: (background?: boolean) => void }) {
  const live = useLiveFile(b.type, b.id, b.title)
  const gone = live.deleted
  const kind = b.type === 'file' ? kindOfName(live.name) : undefined
  const c = docCard(b.type, live.name, kind)
  const excerpt = live.text?.trim() ? live.text.split('\n').slice(0, 8).join('\n').slice(0, 400) : ''
  return (
    <DocCard name={live.name} label={c.label} icon={c.icon} gone={gone} flash={flash} onOpen={onOpen}
      thumb={excerpt ? <span className="file-thumb large doc-excerpt" aria-hidden="true"><code className={/\.(md|txt)$/i.test(live.name) ? 'prose' : ''}>{excerpt}</code></span>
        : <FileThumb large type={b.type === 'doc' ? 'doc' : 'file'} id={c.thumb && !live.text ? b.id : undefined} version={b.version} kind={kind} title={live.name} />}
      actions={gone ? undefined : <>
        <span className="hint">{b.version ? `v${b.version} · ` : ''}{formatShort(entry.createdAt, now)}</span>
        <span className="spacer" />
        {history || <Button type="button" onClick={(e) => onOpen(backgroundClick(e))} variant="ghost" size="sm">{t('Open')}</Button>}
        <FileMenu f={{ type: b.type as 'file', id: b.id, name: live.name, version: b.version, agentId: entry.agentId }} hide={history ? [] : ['open']} />
      </>} />
  )
}

/** Why a reply that could have used the ChatGPT plan went to the API key. */
const SKIPPED_PLAN: Partial<Record<PayReason, string>> = {
  image: 'This message had an image, which the ChatGPT plan cannot take.',
  not_on_plan: 'This model is not on your ChatGPT plan.',
  plan_limit: 'Your ChatGPT plan limit was reached.',
}

/** Dev-mode footer under a reply: model, tokens, cost, latency, tool calls for the turn so far. */
function TurnFooter({ t }: { t: TurnStats }) {
  const model = t.model.slice(t.model.indexOf(':') + 1)
  return (
    <div className="turn-foot hint tnum" aria-label={tr('Turn details')}>
      <span className="row gap"><ProviderLogo model={t.model} size={12} />{model}</span>
      <span>{tokenParts(t).join(' · ')}</span>
      <span>{costLabel(t.usd, t.priced ? 1 : 0, t.priced ? 0 : 1)}</span>
      <span>{formatMs(t.ms)}</span>
      {t.billing === 'subscription' && <span>{tr('ChatGPT plan')}</span>}
      {t.billing === 'api_key' && <span>{tr('Your key')}</span>}
      {t.billing === 'local' && <span>{tr('On this Mac')}</span>}
      {t.toolCalls > 0 && <span>{tr('{toolCalls} tool call{v1}', { toolCalls: t.toolCalls, v1: t.toolCalls === 1 ? '' : 's' })}</span>}
    </div>
  )
}

/** An incoming Bot-to-Bot message: from another Bot, not the owner. */
function IncomingBubble({ b }: { b: Extract<Entry['body'], { kind: 'user_message' }> & { from: NonNullable<Extract<Entry['body'], { kind: 'user_message' }>['from']> } }) {
  const { agents, select, setFocusEntry } = useApp()
  const sender = agents.find((a) => a.id === b.from.agentId)
  const del = b.from.delegated
  return (
    <div className="row-incoming">
      <div className="bubble incoming">
        <div className="incoming-head">
          <Icon name="arrowIn" size={12} />
          <Avatar agent={sender ?? { id: b.from.agentId, name: b.from.name }} size="sm" />
          <span className="badge" data-testid="sender-label">{t('Agent')}</span>
          <span>{t('from')}{' '}
            {sender ? <button type="button" className="link-btn" onClick={() => select(sender.id)}>{b.from.name}</button> : <strong>{b.from.name}</strong>}
          </span>
          {b.from.hop > 1 && <span className="badge">{t('hop {hop}', { hop: b.from.hop })}</span>}
          {del && <span className="badge">{t('Delegated by {name}', { name: b.from.name })}</span>}
          {del && sender && <button type="button" className="link-btn" onClick={() => { select(sender.id); setFocusEntry({ agentId: sender.id, entryId: del.messageId }) }}>{t('View original')}</button>}
        </div>
        <div className="pre-wrap"><MentionText text={plain(b.text)} /></div>
      </div>
    </div>
  )
}

/** Numbered like the server's <excerpts> block, so [n] in the reply lines up. */
function Sources({ items, agentId }: { items?: ManifestItem[]; agentId: string }) {
  const { openBeside } = useApp()
  const seen = new Set<string>()
  const list = (items ?? []).filter((i) => i.plugin === 'retrieval' && !seen.has(i.id + i.label) && !!seen.add(i.id + i.label))
  if (!list.length) return null
  return (
    <div className="sources hint">{t('Sources:')}{' '}
      {list.map((i, n) => {
        const t = targetOf(i)
        return t?.t === 'beside'
          ? <button key={i.id + i.label} type="button" className="chip" onClick={() => openBeside(t.item, agentId)}>[{n + 1}] {i.label}</button>
          : <span key={i.id + i.label} className="chip">[{n + 1}] {i.label}</span>
      })}
    </div>
  )
}

/** The owner's message text; a very long paste collapses behind Show more (still plain selectable text). */
function UserText({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = clipLong(text)
  return (
    <>
      <div className="pre-wrap" data-testid="user-text"><MentionText text={long && !open ? long : text} /></div>
      {long && <Button type="button" onClick={() => setOpen((v) => !v)} variant="ghost" size="sm" aria-expanded={open}>{open ? t('Show less') : t('Show more')}</Button>}
    </>
  )
}

/** What the server did with a message sent while the Bot was working, until the Bot's next reply shows it was taken up. */
function useSendInfo(entry: Entry, unsent?: boolean) {
  const mode = useSendMode(entry.entryId)
  const answered = useChatSelect((entries) => { const i = entries.findIndex((e) => e.entryId === entry.entryId); return i >= 0 && entries.slice(i + 1).some((e) => e.body.kind === 'assistant_text' && !e.body.streaming) })
  return { unsent, mode, answered } // what the server did (reply mode, entry flags), never a client guess
}

/** Whether the bubble waits: held in the queue, routed into the running turn and not read yet, or sent while the Bot was busy and not stored yet. */
function useWaiting(entry: Entry, unsent?: boolean): boolean {
  const p = usePending(entry.entryId)
  const b = entry.body.kind === 'user_message' ? entry.body : undefined
  return isWaitingSend({ unsent, queued: b?.queued, steering: b?.steering, pending: !!p?.queued, failed: !!p?.failed })
}

/** The user bubble: muted while its message waits (see useWaiting), normal once the Bot takes it up; marked when its send failed. */
function UserBubble({ entry, unsent, children }: { entry: Entry; unsent?: boolean; children: React.ReactNode }) {
  const q = useWaiting(entry, unsent)
  const p = usePending(entry.entryId)
  const failed = !!p?.failed
  // Every send shows at once, grey until the server has it (a failed one stays grey, with Retry under it).
  return <div className={`bubble user${q ? ' queued' : ''}${p && !q ? ' sending' : ''}${failed ? ' failed' : ''}`} {...(q ? { title: t('Queued: the Bot reads it at its next step'), 'aria-label': 'Queued' } : {})}>{children}</div>
}

/** Under a waiting bubble: "Queued", plus Send now / Don't send once the server holds it in the queue. A failed send: "Not sent" with Retry and Edit. */
function SendState({ entry, unsent }: { entry: Entry; unsent?: boolean }) {
  const p = usePending(entry.entryId)
  const waiting = useWaiting(entry, unsent)
  if (p?.failed) {
    const h = pendingActions(entry.agentId)
    return (
      <div className="send-failed" role="alert">
        <span className="send-state-label">{t('Not sent: {failed}', { failed: p.failed })}</span>
        {h && <Button variant="ghost" size="sm" data-testid="outbox-retry" onClick={() => h.retry(p.id)}>{t('Retry')}</Button>}
        {h && <Button variant="ghost" size="sm" data-testid="outbox-edit" onClick={() => h.edit(p.id)}>{t('Edit')}</Button>}
      </div>
    )
  }
  if (!waiting) return null
  return (
    <div className="send-waiting">
      <span className="send-state-label">{t('Queued')}</span>
      {!p && <QueuedActions entry={entry} unsent={unsent} />}
    </div>
  )
}

/** Reactions need the stored entry: a send the server has not echoed yet has none. */
function UserReactions({ entry }: { entry: Entry }) {
  const p = usePending(entry.entryId)
  if (p || entry.body.kind !== 'user_message') return null
  const b = entry.body
  return <><ReactionPills entry={entry} reactions={b.reactions} /><ReactionBar entry={entry} reactions={b.reactions} quote={b.text} saveTo={b.text.length > 200 ? entry.agentId : undefined} /></>
}

/** A message waiting for the running turn (queued behind it, or typed into it and not read yet): send it now (cutting the step in flight), or don't send it. No label: the muted bubble already says it waits. */
function QueuedActions({ entry, unsent }: { entry: Entry; unsent?: boolean }) {
  const [busy, setBusy] = useState(false)
  const chat = useContext(ChatEntries)
  if (!isQueuedSend({ unsent, queued: entry.body.kind === 'user_message' && (entry.body.queued || entry.body.steering) })) return null
  const go = (action: 'cancel' | 'remove') => { if (sentNowJustPressed()) return; setBusy(true); api.queuedAction(entry.agentId, entry.entryId, action).catch(notifyError).finally(() => setBusy(false)) }
  // Send now: the bubble goes up into the transcript on the press (this row unmounts with it, so a second press cannot happen); a refused or failed request brings it back here, still waiting, to press again.
  const now = () => {
    const id = entry.entryId
    if (sentNowJustPressed() || !markSentNow(id, newestSeq(chat.get(), (e) => !!pendingOf(e)))) return
    api.queuedAction(entry.agentId, id, 'now').catch((e) => { unmarkSentNow(id); notifyError(e) })
  }
  return (
    <div className="queued-actions" role="group" aria-label={t('Waiting to send')}>
      <Button variant="ghost" size="sm" icon="send" disabled={busy} onClick={now}>{t('Send now')}</Button>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => go('cancel')}>{t('Don\'t send')}</Button>
      <Button variant="ghost" size="sm" icon="edit" disabled={busy} aria-label={t('Edit queued message')} onClick={() => { if (sentNowJustPressed()) return; setBusy(true); void editQueued(entry).then((err) => { if (err) notifyError(new Error(err)) }).finally(() => setBusy(false)) }}>{t('Edit')}</Button>
      <Button variant="ghost" size="sm" icon="trash" disabled={busy} aria-label={t('Remove queued message')} onClick={() => go('remove')}>{t('Remove')}</Button>
    </div>
  )
}

/** "Steered" / "Not sent" under a message sent while the Bot was working. */
function SendChip({ entry, unsent }: { entry: Entry; unsent?: boolean }) {
  const t = sendChipText(useSendInfo(entry, unsent))
  return t ? <div className="steer-chip hint" role="status">{t}</div> : null
}

/** `noByline`: the group-chat sender run already shows the name and avatar. */
export const EntryView = memo(function EntryView({ entry, showAuthor, noByline }: { entry: Entry; showAuthor: boolean; noByline?: boolean }) {
  const { agents, openInLibrary, devMode, navigate, openBeside, tasks } = useApp()
  const names = useMentionNames()
  const b = entry.body
  const quoted = useChatSelect((entries) => b.kind === 'assistant_text' && showsQuote(entries, entry.entryId, b.replyTo))
  const again = useChatSelect((entries) => (b.kind === 'error' ? retryText(entries) : undefined))
  // A different Bot wrote this than the chat's owner: a crew thread, an invited @Bot reply, a routed reply in the main chat.
  const foreign = !!entry.authorAgentId && entry.authorAgentId !== entry.agentId
  const author = !noByline && (showAuthor || foreign) && entry.authorAgentId ? agents.find((a) => a.id === entry.authorAgentId) : undefined
  const byline = author ? (
    <div className="byline"><Avatar agent={author} size="sm" /> <span>{author.name}</span></div>
  ) : null

  switch (b.kind) {
    case 'user_message':
      if (b.from) return <IncomingBubble b={{ ...b, from: b.from }} />
      if (b.initiator !== 'user') {
        return (
          <div className="sysline">
            <span className="badge" data-testid="sender-label">{b.initiator === 'agent' || !(b.initiator in SYSTEM_LINE) ? t('Agent') : t('Automation')}</span>
            <span>{SYSTEM_LINE[b.initiator as keyof typeof SYSTEM_LINE] ?? t('Bot message')}</span>
            {b.initiator === 'routine' && <button type="button" className="link-btn" onClick={() => navigate('routines')}>{t('Open automation')}</button>}
            {b.text && <details><summary className="sr-only">{t('Show prompt')}</summary><div className="pre-wrap">{b.text}</div></details>}
          </div>
        )
      }
      return (
        <div className="row-user">
          <div className="msg msg-user">
          <QuoteLine replyTo={b.replyTo} />
          <UserBubble entry={entry} unsent={b.unsent}>
            {b.images && b.images.length > 0 && (
              <MessageThumbs agentId={entry.agentId} images={b.images} />
            )}
            {b.attachments?.some((a) => a.web) && (
              <div className="page-refs">
                {b.attachments.filter((a) => a.web).map((a) => (
                  <PageChip key={a.id} url={a.web!.url} title={`${a.web!.title} \u2014 ${a.web!.url}`} onClick={() => openWebTab(entry.agentId, a.web!.url)} />
                ))}
              </div>
            )}
            {b.attachments?.some((a) => !a.web) && (
              <div className="doc-cards">
                {b.attachments.filter((a) => !a.web).map((a) => (
                  <DocCard key={a.id} name={displayName(a.name)} {...docCard('attachment', a.name, a.kind)} label={`${docCard('attachment', a.name, a.kind).label} · ${a.pages ? `${a.pages} p` : fmtSize(a.size)}`} onOpen={() => openInLibrary({ type: 'attachment', id: a.id, title: a.name, kind: a.kind }, entry.agentId)}
                    thumb={<AttachmentThumb id={a.id} name={a.name} kind={a.kind} />} />
                ))}
              </div>
            )}
            {b.text && <UserText text={answerText(b.text)} />}
          </UserBubble>
          <SendChip entry={entry} unsent={b.unsent} />
          <SendState entry={entry} unsent={b.unsent} />
          <UserReactions entry={entry} />
          </div>
        </div>
      )
    case 'assistant_text': {
      const text = replyText(b)
      if (!text && b.streaming) return null
      return (
        <div className={`assistant msg${b.held && devMode ? ' held' : ''}`}>
          {byline}
          {quoted && <QuoteLine replyTo={b.replyTo} />}
          {b.tag && <MsgTag tag={b.tag} at={entry.createdAt} />}
          {b.proactive?.source === 'routine'
            ? devMode && <MetaRow meta={routineMeta(b, 'assistant_text')!} />
            : <>
                {b.proactive && <ProactiveBadge source={b.proactive.source} why={b.proactive.why} held={devMode && b.held} />}
                {devMode && !b.proactive && b.held && <ProactiveBadge source="" why="" held />}
              </>}
          {!text && !b.streaming ? <p className="hint">{t('(empty response)')}</p> : b.plain ? <p className="pre-wrap">{text}</p> : <Markdown text={text} streaming={b.streaming} caret={devMode} saveTo={entry.authorAgentId ?? entry.agentId} mentions={names} />}
          {b.stopped && !b.streaming && <div className="stopped-mark hint">{t('Stopped')}</div>}
          {!b.streaming && <PreviewCard text={text} agentId={entry.authorAgentId ?? entry.agentId} />}
          {b.turn?.billing === 'api_key' && b.turn.payReason && SKIPPED_PLAN[b.turn.payReason] && !b.streaming && <div className="turn-foot hint" title={SKIPPED_PLAN[b.turn.payReason]}>{t('Billed to API key')}</div>}
          {devMode && <Sources items={b.turn?.manifest} agentId={entry.agentId} />}
          {devMode && b.turn && !b.streaming && <TurnFooter t={b.turn} />}
          <ReactionPills entry={entry} reactions={b.reactions} />
          <ReactionBar entry={entry} reactions={b.reactions} quote={text} saveTo={!b.streaming && text.length > 200 ? (entry.authorAgentId ?? entry.agentId) : undefined} />
        </div>
      )
    }
    case 'thinking':
      return <Thinking summary={b.summary} streaming={b.streaming} ms={b.ms} />
    case 'tool_call':
      return botToolKind(b.name, b.input) ? <BotToolCard entry={entry as WithNested} /> : <>{byline}<ToolCard tool={b} entryId={entry.entryId} agentId={entry.agentId} /></>
    case 'approval':
      return <>{byline}<ApprovalCard key={b.approvalId} approval={b} agentId={entry.agentId} /></>
    case 'routine_event':
      return (
        <div className="meta-row hint">{t('Routine {event} · {name}', { event: b.event, name: b.name })}</div>
      )
    case 'routine_report':
      return (
        <div className={`assistant${b.held && devMode ? ' held' : ''}`}>
          {byline}
          <MsgTag tag={`⏰ ${b.name}`} at={entry.createdAt} />
          {devMode && <MetaRow meta={routineMeta(b, 'routine_report')!} />}
          <Markdown text={b.text} />
        </div>
      )
    case 'task_event':
      if (b.taskKind === 'subagent' && b.event === 'finished' && b.result) return <SubagentResult title={b.title} result={b.result} />
      return (
        <div className={`quiet-card task-${b.event}`}>
          <span className="quiet-label">{b.taskKind === 'subagent' ? t('Helper') : b.taskKind === 'cli' ? t('Coding') : b.taskKind === 'build' ? t('Build') : t('Shell task')} {b.event}</span>
          <strong className="truncate">{b.title}</strong>
          {b.result && <details className="quiet-more"><summary>{t('Result')}</summary><pre>{b.result}</pre></details>}
          {b.event === 'failed' && <RetryTask id={b.taskId} />}
        </div>
      )
    case 'document':
      return (
        <div className="quiet-card">
          <span className="quiet-label"><Icon name="file" size={13} /> {t('Document')}</span>
          <strong className="truncate">{b.title}</strong>
          <span className="spacer" />
          <Button onClick={() => openInLibrary({ type: 'doc', id: b.documentId, title: b.title }, entry.agentId)} variant="ghost" size="sm">{t('Open')}</Button>
        </div>
      )
    case 'artifact':
      return <ArtifactCard entry={entry} body={b} />
    case 'event_line':
      if (b.items?.length) {
        return (
          <div className="sysline">
            <details>
              <summary>{b.text}</summary>
              <div>{b.items.map((item, i) => <div key={i}>{item}</div>)}</div>
            </details>
          </div>
        )
      }
      return b.open
        ? <Button variant="ghost" className="sysline" onClick={() => openEventLine(b.open!, navigate, undefined, (id) => openBeside({ type: 'code', id, title: b.text }, entry.agentId))}>{b.text}</Button>
        : <div className="sysline">{b.text}</div>
    case 'notice': {
      if (isFinishedLine(b.text)) return null
      const nb = noticeBlock(b.text)
      if (nb) return <details className="notice-block quiet-more"><summary title={t('Full report')}>{nb.head}</summary><div className="notice-body"><Markdown text={nb.body} /></div></details> /* one folded line: the result card above already says the same facts */
      return <div className="notice"><span>{b.text === 'New conversation' ? `${t("New conversation")} · ${clock(entry.createdAt)}` : sessionNoticeTitle(b.text) !== null ? t('Started coding session {title}', { title: sessionNoticeTitle(b.text) ?? '' }) : b.msg ? tMsg(b.msg) : b.text}</span></div>
    }
    case 'error': {
      const v = errorView(b, devMode)
      const actions = <>
        {v.retry && again && <Button type="button" onClick={() => { api.sendPrompt(entry.agentId, again).catch((e) => reportChatError(entry.agentId, e)) }} size="sm">{t('Try again')}</Button>}
        {v.detail && <details className="quiet-more"><summary>{t('Details')}</summary><pre>{v.detail}</pre></details>}
        {b.code === NEEDS_UNATTENDED_MODEL && <BackgroundModelFix lead="" retry={b.routineId ? () => api.runRoutine(b.routineId!) : again ? () => api.sendPrompt(entry.agentId, again) : undefined} />}
      </>
      // The failure itself is an error toast (lib/chatToasts.ts); the chat keeps a small marker on that turn that opens to the message and the same actions.
      if (!devMode) {
        return (
          <details className="error-entry error-mark">
            <summary aria-label={`This turn failed: ${v.text}`}><Icon name="x" size={12} /><span>{t('Failed')}</span></summary>
            <div className="error-mark-body">{v.text}{actions}</div>
          </details>
        )
      }
      return (
        <div className="error-entry" role="alert">
          <span className="error-entry-ico"><Icon name="x" size={14} /></span>
          <span className="grow">
            {v.text}
            {actions}
          </span>
        </div>
      )
    }
    case 'suggestion':
      return <SuggestionCard s={b} />
    case 'digest':
      return <DigestCard digest={b} />
    case 'outbox':
      return <OutboxCard o={b} />
    case 'widget':
      if (!decisionWidget(b.type)) return <div className="tool-line hint" role="status">{b.fallback || b.type}</div>
      { const Row = entryRows[b.type]; if (Row) return <Row entry={{ ...entry, body: b }} /> }
      return <WidgetCard entry={{ ...entry, body: b }} />
    case 'plan':
      return <PlanRecord todos={b.todos} entry={entry} />
    default: // a kind from a newer server
      return <div className="sysline" role="status">{t('This item needs a newer version of Tabs.')}</div>
  }
})
