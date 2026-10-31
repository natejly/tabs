import { useState, type FC } from 'react'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../kit'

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
  <button type="button" className="btn sm ghost icon wg-dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => void act('dismiss')}>×</button>
)

const Choice: FC<WidgetProps> = ({ data, state, act }) => {
  const options: { id: string; label: string }[] = Array.isArray(data?.options) ? data.options : []
  const multi = data?.multi === true
  const [picked, setPicked] = useState<string[]>([])
  const [other, setOther] = useState('')
  const sendOther = () => { if (other.trim()) void act('answer', { other: other.trim() }) }
  return (
    <Card>
      <Head d={data} />
      {state === 'active' && (
        <>
          {multi ? (
            <Actions>
              {options.map((o) => (
                <label key={o.id} className="wg-check check">
                  <input type="checkbox" checked={picked.includes(o.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, o.id] : p.filter((x) => x !== o.id)))} /> {String(o.label)}
                </label>
              ))}
              <ActionButton primary label="Send" disabled={!picked.length} onClick={() => void act('answer', { options: picked.join('\n') })} />
            </Actions>
          ) : (
            <Actions>
              {options.map((o) => <ActionButton key={o.id} label={String(o.label)} onClick={() => void act('answer', { option: o.id })} />)}
            </Actions>
          )}
          {data?.other !== false && (
            <Actions>
              <input
                className="wg-other" type="text" aria-label="Other answer" placeholder="Other…" maxLength={500} value={other}
                onChange={(e) => setOther(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); sendOther() } }}
              />
              <ActionButton label="Send" disabled={!other.trim()} onClick={sendOther} />
            </Actions>
          )}
          <Actions><Dismiss act={act} /></Actions>
        </>
      )}
    </Card>
  )
}

const Confirm: FC<WidgetProps> = ({ data, state, act }) => (
  <Card>
    <Head d={data} />
    {state === 'active' && (
      <Actions>
        <ActionButton primary label={String(data?.label ?? 'Yes')} onClick={() => void act('confirm')} />
        <ActionButton label="Not now" onClick={() => void act('decline')} />
        <Dismiss act={act} />
      </Actions>
    )}
  </Card>
)

const Form: FC<WidgetProps> = ({ data, state, act }) => {
  const fields: { id: string; label: string; placeholder?: string }[] = Array.isArray(data?.fields) ? data.fields : []
  const [vals, setVals] = useState<Record<string, string>>({})
  const send = () => {
    const answers: Record<string, string> = {}
    for (const f of fields) {
      const v = (vals[f.id] ?? '').trim()
      if (!v) return
      answers[f.id] = v
    }
    if (!fields.length) return
    void act('answer', { answers: JSON.stringify(answers) })
  }
  const ready = fields.length > 0 && fields.every((f) => (vals[f.id] ?? '').trim())
  return (
    <Card>
      <Head d={data} />
      {state === 'active' && (
        <>
          <div className="wg-compose">
            {fields.map((f) => (
              <label key={f.id} className="wg-field">
                <span className="wg-meta">{String(f.label)}</span>
                <input
                  type="text" maxLength={500} value={vals[f.id] ?? ''} aria-label={String(f.label)}
                  placeholder={String(f.placeholder ?? '')}
                  onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }}
                />
              </label>
            ))}
          </div>
          <Actions>
            <ActionButton primary label="Send" disabled={!ready} onClick={send} />
            <Dismiss act={act} />
          </Actions>
        </>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'core.choice': Choice, 'core.confirm': Confirm, 'core.form': Form }
