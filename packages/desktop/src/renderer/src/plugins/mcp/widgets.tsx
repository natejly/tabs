import { useState, type FC } from 'react'
import { Checkbox, Field, Select } from '../../ui'
import { ActionButton, Actions, Card, Meta, Row, type WidgetProps } from '../../widgets/kit'
import { elicitContent, elicitLink, elicitStart } from '../claude-code/tab/ElicitCard'

/** An MCP server asks the owner something mid-call (form or link). The answer goes to the server only; the card never keeps it. Text is the server's, shown as plain text. */
const Elicit: FC<WidgetProps> = ({ data, state, act }) => {
  const fields = Array.isArray(data?.fields) ? data.fields : []
  const [vals, setVals] = useState(() => elicitStart(fields))
  const set = (k: string, v: string | boolean) => setVals((p) => ({ ...p, [k]: v }))
  const link = data?.mode === 'url' ? elicitLink(data.url) : undefined
  const form = elicitContent(fields, vals)
  const open = state === 'active'
  return (
    <Card>
      <Row><strong className="wg-title">{String(data?.server ?? 'An MCP server')} asks</strong></Row>
      {data?.message ? <Row><Meta>{String(data.message)}</Meta></Row> : null}
      {data?.mode === 'url' ? (
        <Row><Meta>Opens in your browser at <strong>{link ? new URL(link).host : 'no web link'}</strong></Meta><Meta><span className="truncate">{String(data.url ?? '')}</span></Meta></Row>
      ) : open && fields.map((f: any) => {
        const label = <>{String(f.label || f.name)}{f.required ? ' (required)' : ''}</>
        const v = vals[f.name]
        if (f.type === 'boolean') return <Row key={f.name}><Checkbox checked={v === true} onChange={(on) => set(f.name, on)} label={label} /></Row>
        if (f.type === 'enum') return <Row key={f.name}><Select label={String(f.label || f.name)} value={typeof v === 'string' ? v : ''} options={(f.options ?? []).map((o: string) => ({ value: o, label: String(o) }))} onChange={(x) => set(f.name, x)} /></Row>
        return <Row key={f.name}><Field label={label}>{(id) => <input id={id} className="wg-other" type={f.type === 'number' ? 'number' : 'text'} maxLength={2000} value={typeof v === 'string' ? v : ''} onChange={(x) => set(f.name, x.target.value)} />}</Field></Row>
      })}
      {open && (
        <Actions>
          {data?.mode === 'url'
            ? <ActionButton primary label="Open link" disabled={!link} onClick={() => { if (link) { void window.desktop.openExternal(link); void act('answer') } }} />
            : <ActionButton primary label="Submit" disabled={form.missing.length > 0} onClick={() => void act('answer', { values: JSON.stringify(form.content) })} />}
          <ActionButton label="Decline" onClick={() => void act('decline')} />
          <ActionButton label="Cancel" onClick={() => void act('cancel')} />
        </Actions>
      )}
    </Card>
  )
}

export const renderers: Record<string, FC<WidgetProps>> = { 'mcp.elicit': Elicit }
