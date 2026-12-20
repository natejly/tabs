import { NEEDS_UNATTENDED_MODEL } from '@boathouse/protocol'
import { useEffect, useRef, useState, type FC } from 'react'
import { api } from '../../api'
import { Icon } from '../../components/icons'
import { BackgroundModelFix } from '../../components/BackgroundModelFix'
import { emit } from '../../lib/bus'
import { useAppOptional } from '../../context'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { Button, Checkbox, Kbd } from '../../ui'
import { choiceIndex, isTyping, lastShown } from '../../lib/choiceKeys'
import { useViewActive } from '../../components/KeepAlive'
import { t } from '../../../../shared/i18n'

const Head = ({ d: raw }: { d?: { title?: string; body?: string } | null }) => {
  const d = raw ?? {}
  return (
    <>
      <Row><strong className="wg-title">{String(d.title ?? '')}</strong></Row>
      {d.body ? <Row><Meta>{String(d.body)}</Meta></Row> : null}
    </>
  )
}

/** Closes the card without answering (no turn; the Bot is told on its next one). */
const Dismiss = ({ act }: Pick<WidgetProps, 'act'>) => (
  <Button type="button" onClick={() => void act('dismiss')} variant="ghost" size="sm" className="wg-dismiss">{t('Dismiss')}</Button>
)

const Choice: FC<WidgetProps> = ({ data, state, act }) => {
  const options: { id: string; label: string }[] = Array.isArray(data?.options) ? data.options : []
  const multi = data?.multi === true
  const [picked, setPicked] = useState<string[]>([])
  const [other, setOther] = useState('')
  const sendOther = () => { if (other.trim()) void act('answer', multi ? { options: picked.join('\n'), other: other.trim() } : { other: other.trim() }) }
  const sendMulti = () => { if (picked.length || other.trim()) void act('answer', { options: picked.join('\n'), ...(other.trim() ? { other: other.trim() } : {}) }) }
  const root = useRef<HTMLDivElement>(null)
  const numbered = !multi && options.length > 1 && options.length <= 9
  const viewActive = useViewActive() // a hidden (kept-alive) chat's card takes no digits
  // 1-9 answer the newest open choice card at once (AffectUI's Decision Card); a field with focus keeps its digits.
  useEffect(() => {
    if (state !== 'active' || !numbered || !viewActive) return
    const onKey = (e: KeyboardEvent) => {
      if (lastShown(document.querySelectorAll('.wg-choice[data-active]')) !== root.current) return
      const i = choiceIndex(e, options.length, isTyping(document.activeElement))
      if (i === null) return
      e.preventDefault(); void act('answer', { option: options[i]!.id })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state, numbered, options, act, viewActive])
  return (
    <div ref={root} className="wg-choice" {...(state === 'active' ? { 'data-active': '' } : {})}>
    <Card>
      <Head d={data} />
      {state === 'active' && (
        <>
          {multi ? (
            <Actions>
              {options.map((o) => (
                <Checkbox key={o.id} className="wg-check" checked={picked.includes(o.id)} onChange={(v) => setPicked((p) => (v ? [...p, o.id] : p.filter((x) => x !== o.id)))} label={<>{String(o.label)}</>} />
              ))}
            </Actions>
          ) : (
            numbered ? (
              <div className="wg-options" role="group" aria-label={t('Options')}>
                {options.map((o, i) => (
                  <Button key={o.id} variant="secondary" size="sm" className="wg-option" aria-keyshortcuts={String(i + 1)} onClick={() => void act('answer', { option: o.id })}>
                    <Kbd>{i + 1}</Kbd><span className="wg-option-label">{String(o.label)}</span>
                  </Button>
                ))}
              </div>
            ) : (
              <Actions>
                {options.map((o) => <ActionButton key={o.id} label={String(o.label)} onClick={() => void act('answer', { option: o.id })} />)}
              </Actions>
            )
          )}
          {data?.other !== false && (
            <Actions>
              <input
                className="wg-other" type="text" aria-label={t('Other answer')} placeholder={t('Other…')} maxLength={500} value={other}
                onChange={(e) => setOther(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); sendOther() } }}
              />
              {!multi && <ActionButton label={t('Send')} disabled={!other.trim()} onClick={sendOther} />}
            </Actions>
          )}
          <Actions>
            {multi && <ActionButton primary label={t('Send')} disabled={!picked.length && !other.trim()} onClick={sendMulti} />}
            <Dismiss act={act} />
          </Actions>
        </>
      )}
    </Card>
    </div>
  )
}

const Confirm: FC<WidgetProps> = ({ data, state, act }) => (
  <Card>
    <Head d={data} />
    {state === 'active' && (
      <Actions>
        <ActionButton primary label={String(data?.label ?? 'Yes')} onClick={() => void act('confirm')} />
        <ActionButton label={t('No')} onClick={() => void act('decline')} />
        <Dismiss act={act} />
      </Actions>
    )}
  </Card>
)

const str = (a: unknown): string[] => (Array.isArray(a) ? a.map(String) : [])
const COLLAPSE = 5

const Plan: FC<WidgetProps> = ({ data, state, note, act }) => {
  const steps = str(data?.steps)
  const [all, setAll] = useState(false)
  const shown = all ? steps : steps.slice(0, COLLAPSE)
  const sec = (label: string, items: string[]) => items.length ? (
    <Row><Meta>{label}</Meta><ul className="wg-plan-sec">{items.map((x, i) => <li key={i}>{x}</li>)}</ul></Row>
  ) : null
  return (
    <Card label={t('Plan')}>
      <Head d={data} />
      {data?.summary ? <Row>{String(data.summary)}</Row> : null}
      <ol className="wg-plan-steps">{shown.map((x, i) => <li key={i}>{x}</li>)}</ol>
      {steps.length > COLLAPSE && <Actions><Button type="button" onClick={() => setAll(!all)} variant="ghost" size="sm">{all ? t('Show fewer') : `Show ${steps.length - COLLAPSE} more`}</Button></Actions>}
      {sec('Files', str(data?.files))}
      {sec('Risks', str(data?.risks))}
      {sec('Assumptions', str(data?.assumptions))}
      {data?.path ? <Row><Meta>{t('Saved to Library: {v0}', { v0: String(data.path) })}</Meta></Row> : null}
      {state === 'active' ? (
        <Actions>
          <ActionButton primary label={t('Build')} onClick={() => void act('build')} />
          <ActionButton label={t('Revise')} onClick={() => emit('focus-composer')} />
        </Actions>
      ) : note ? <Row><Meta>{note}</Meta></Row> : null}
    </Card>
  )
}

type Q = { id: string; header?: string; question: string; options: { id: string; label: string }[]; multi: boolean }
type Ans = Record<string, { options?: string[]; other?: string }>
/** Every question needs a pick or Other text; empty entries are dropped. */
export function buildAnswers(qs: Q[], picks: Record<string, string[]>, others: Record<string, string>): string | null {
  const out: Ans = {}
  for (const q of qs) {
    const options = picks[q.id] ?? [], other = (others[q.id] ?? '').trim()
    if (!options.length && !other) return null
    out[q.id] = { ...(options.length ? { options } : {}), ...(other ? { other } : {}) }
  }
  return JSON.stringify(out)
}

/** The one line a settled question collapses to: the header (the card title minus its "Claude Code: " lead) and what was answered. */
export const askedLine = (data: { title?: string; questions?: { header?: string }[] } | null | undefined, answer: string): string => {
  const heads = (data?.questions ?? []).map((q) => q.header).filter(Boolean).join(' / ')
  return `Asked: ${heads || String(data?.title ?? 'question').replace(/^Claude Code: /, '')} \u2192 ${answer}`
}

export const Questions: FC<WidgetProps> = ({ data, state, note, act }) => {
  const decided = data?.decided as { answers: string[]; reason: string } | undefined // a Claude Code question the Bot answered: the owner can override (Submit) or Keep
  const qs: Q[] = Array.isArray(data?.questions) ? data.questions : []
  const [picks, setPicks] = useState<Record<string, string[]>>({})
  const [others, setOthers] = useState<Record<string, string>>({})
  const answers = buildAnswers(qs, picks, others)
  const card = (
    <Card>
      <Head d={data} />
      {decided && <Row><Meta>{t('Answered: {v0} — {reason}', { v0: decided.answers.join(' / '), reason: decided.reason })}</Meta></Row>}
      {qs.map((q) => (
        <div key={q.id} className="wg-q">
          {q.header ? <span className="wg-q-head">{String(q.header)}</span> : null}
          <strong>{String(q.question)}</strong>
          {state === 'active' && (
            <>
              {(q.options ?? []).map((o) => (
                <label key={o.id} className="wg-check check">
                  <input
                    type={q.multi ? 'checkbox' : 'radio'} name={`q-${q.id}`} checked={(picks[q.id] ?? []).includes(o.id)}
                    onChange={(e) => setPicks((p) => ({ ...p, [q.id]: q.multi ? (e.target.checked ? [...(p[q.id] ?? []), o.id] : (p[q.id] ?? []).filter((x) => x !== o.id)) : [o.id] }))}
                  /> {String(o.label)}
                </label>
              ))}
              <input className="wg-other" type="text" aria-label={`Other answer for ${q.question}`} placeholder={t('Other…')} maxLength={500} value={others[q.id] ?? ''} onChange={(e) => setOthers((p) => ({ ...p, [q.id]: e.target.value }))} />
            </>
          )}
        </div>
      ))}
      {state === 'active' && (
        <Actions>
          <ActionButton primary label={decided ? t('Override') : t('Submit')} disabled={!answers || answers.length > 4000} onClick={() => answers && void act('answer', { answers })} />
          {decided ? <ActionButton label={t('Keep')} onClick={() => void act('dismiss')} /> : <Dismiss act={act} />}
        </Actions>
      )}
    </Card>
  )
  // Settled: one muted line, the full question behind a click. Unanswered ones need the owner and stay cards.
  return state === 'done' && note ? <details className="wg-srow"><summary><span className="wg-srow-sum">{askedLine(data, note)}</span></summary>{card}</details> : card
}
;(Questions as { ownNote?: (state: string) => boolean }).ownNote = (state) => state === 'done' // its note is the line's answer

/** What a plugin posts with `ctx.inbox.publish`: a message in the Bot's chat, with its inline actions while it still waits on the owner. */
const Notice: FC<WidgetProps> = ({ data, state, note, act }) => {
  const navigate = useAppOptional()?.navigate // the widget gallery and tests render it without an app
  const actions: { id: string; label: string; style?: string; ownerOnly?: boolean; url?: string; navigate?: string }[] = Array.isArray(data?.actions) ? data.actions : []
  const items: { text: string; hint?: string; label?: string; navigate?: string }[] = Array.isArray(data?.items) ? data.items : []
  const run = (a: (typeof actions)[number]) => (a.url ? void window.desktop.openExternal(a.url) : a.navigate ? navigate?.(a.navigate) : void act(a.ownerOnly ? 'act-owner' : 'act', { action: a.id }))
  const shownActions = actions.filter((a) => state === 'active' || a.navigate || a.url)
  const buttons = shownActions.length > 0 ? <Actions>{shownActions.map((a) => <ActionButton key={a.id} primary={a.style === 'primary'} label={String(a.label)} onClick={() => run(a)} />)}</Actions> : null
  // A status the publisher marked `row` (a coding session failed, is ready, was cut off): one muted line, the rest behind a click.
  if (data?.row) {
    const icon = data.row === 'bad' ? 'x' : data.row === 'ok' ? 'check' : 'moreH'
    return (
      <details className={`wg-srow ${String(data.row)}`}>
        <summary><Icon name={icon} size={13} /><strong className="wg-srow-title">{String(data.title ?? '')}</strong><span className="wg-srow-sum">{String(data.summary ?? '')}{note && state === 'done' ? ` \u00b7 ${note}` : ''}</span></summary>
        <div className="wg-srow-body">{data.summary ? <Meta>{String(data.summary)}</Meta> : null}{buttons}</div>
      </details>
    )
  }
  return (
    <Card>
      <Head d={data} />
      {items.length > 0 && (
        <ul className="wg-items">
          {items.map((it, i) => (
            <li key={i} className="wg-item">
              <div className="wg-item-txt"><span>{String(it.text)}</span>{it.hint ? <span className="hint">{String(it.hint)}</span> : null}</div>
              {it.navigate ? <Button type="button" size="sm" onClick={() => navigate?.(it.navigate!)}>{String(it.label ?? 'Open')}</Button> : null}
            </li>
          ))}
        </ul>
      )}
      {!items.length && data?.summary ? <Row>{data.fix ? <span className="hint">{String(data.summary)}</span> : <span className="wg-meta-line">{String(data.summary)}</span>}</Row> : null}
      {data?.fix?.code === NEEDS_UNATTENDED_MODEL && <Row><BackgroundModelFix lead="" bare retry={data.fix.routineId ? () => api.runRoutine(String(data.fix.routineId)) : undefined} /></Row>}
      {/* A link out of the app (navigate or url) needs no server call, so it stays after the notice settles; calling actions only while it waits. */}
      {buttons}
    </Card>
  )
}

;(Notice as { hidden?: (d: any) => boolean }).hidden = (d) => !(Array.isArray(d?.actions) && d.actions.length > 0) // status rows and item lists without buttons: the Bot says it in words now
;(Notice as { ownNote?: (state: string, data: any) => boolean }).ownNote = (state, data) => state === 'done' && !!data?.row // a row carries its note itself
;(Notice as { alwaysEnabled?: boolean }).alwaysEnabled = true // its links work after it settles; its calling actions are hidden then

/** The one Connect card (a Bot needs an app that is not connected): name, what is missing, one button. Connected: no button. */
export const ConnectCard: FC<WidgetProps> = ({ data, state, act }) => {
  const navigate = useAppOptional()?.navigate
  const name = String(data?.name ?? 'This app')
  const connected = data?.connected === true
  const go = async () => {
    if (data?.enable && !(await act('enable'))) return // turns the app on for this Bot first
    navigate?.(`connect:${String(data?.pluginId ?? '')}`)
  }
  return (
    <Card>
      <Row><strong className="wg-title">{connected ? `${name} is connected` : `Connect ${name}`}</strong></Row>
      {!connected && <Row><Meta>{String(data?.hint || `${name} needs connecting before a Bot can use it.`)}</Meta></Row>}
      {!connected && state === 'active' && <Actions><ActionButton primary label={data?.enable ? t('Turn on and connect') : t('Connect')} onClick={() => void go()} /></Actions>}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'core.connect': ConnectCard, 'core.choice': Choice, 'core.confirm': Confirm, 'core.plan': Plan, 'core.questions': Questions, 'core.notice': Notice }
