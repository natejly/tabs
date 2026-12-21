import { DEFAULT_ROW_LAYOUT, parseRowLayout, ROW_FORMS, ROW_ITEM_LABELS, ROW_LINES, splitItem, type RowLayout, type RowLine } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Button, Select } from '../../ui'
import { schemaPatch } from '../SchemaSettings'
import { t } from '../../../../shared/i18n'

const LINE_LABELS: Record<RowLine, string> = { top: 'Top line', middle: 'Middle line', bottom: 'Bottom line', hidden: 'Hidden' }
const OPTIONS = ROW_LINES.map((value) => ({ value, label: LINE_LABELS[value] }))

/** Move an item to another line (the end of it) or one place within its line. */
export function moveItem(l: RowLayout, v: string, to: RowLine | 'up' | 'down'): RowLayout {
  const out = Object.fromEntries(ROW_LINES.map((k) => [k, [...l[k]]])) as RowLayout
  const from = ROW_LINES.find((k) => out[k].includes(v))!
  const i = out[from].indexOf(v)
  if (to === 'up' || to === 'down') { const j = to === 'up' ? i - 1 : i + 1; if (j < 0 || j >= out[from].length) return l; [out[from][i], out[from][j]] = [out[from][j]!, out[from][i]!]; return out }
  out[from].splice(i, 1); out[to].push(v)
  return parseRowLayout(out) // the title cannot hide; a layout with nothing visible gets its title back
}
const withForm = (l: RowLayout, v: string, form: string): RowLayout => {
  const { id } = splitItem(v)
  return Object.fromEntries(ROW_LINES.map((k) => [k, l[k].map((x) => (x === v ? `${id}:${form}` : x))])) as RowLayout
}

/** Settings > Coding > Session rows: what each row in the Sessions list shows and on which line. Stored as the plugin's `rowLayout`. */
export function RowLayoutSettings() {
  const [layout, setLayout] = useState<RowLayout>(DEFAULT_ROW_LAYOUT)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setLayout(parseRowLayout(s.plugins?.['claude-code']?.rowLayout))).catch(() => {}) }, [])
  const save = async (next: RowLayout) => {
    setErr(null)
    const was = layout
    setLayout(next)
    try { await api.patchSettings(schemaPatch('claude-code', 'rowLayout', JSON.stringify(next))) } catch (e) { setLayout(was); setErr(errText(e)) }
  }
  return (
    <section className="stack gap-3" aria-label={t('Session rows')} data-testid="row-layout">
      <h3 className="code-group">{t('Session rows')}</h3>
      <SettingRow setting="coding.row-layout" label={t('What a session row shows')} desc={t('Arrange the details on each coding-session row: pick the line, and move an item up or down within it. The title always shows.')}>
        <Button variant="ghost" size="sm" onClick={() => void save(DEFAULT_ROW_LAYOUT)}>{t('Reset')}</Button>
      </SettingRow>
      {ROW_LINES.map((line) => (
        <div key={line} className="stack gap-1" data-line={line}>
          <span className="hint">{LINE_LABELS[line]}</span>
          {!layout[line].length && <span className="hint">{t('Nothing')}</span>}
          {layout[line].map((v, i) => {
            const { id, form } = splitItem(v)
            const forms = ROW_FORMS[id]
            return (
              <div key={v} className="row gap" data-item={id}>
                <span className="grow">{ROW_ITEM_LABELS[id]}</span>
                {forms && <Select label={`${ROW_ITEM_LABELS[id]} form`} value={form ?? forms[0]!.value} options={forms} onChange={(f) => void save(withForm(layout, v, f))} />}
                <Select label={`${ROW_ITEM_LABELS[id]} line`} value={line} options={id === 'title' ? OPTIONS.filter((o) => o.value !== 'hidden') : OPTIONS} onChange={(to) => void save(moveItem(layout, v, to as RowLine))} />
                {line !== 'hidden' && <Button variant="ghost" size="sm" className="icon" icon="chevronUp" aria-label={`Move ${ROW_ITEM_LABELS[id]} up`} disabled={i === 0} onClick={() => void save(moveItem(layout, v, 'up'))} />}
                {line !== 'hidden' && <Button variant="ghost" size="sm" className="icon" icon="chevronDown" aria-label={`Move ${ROW_ITEM_LABELS[id]} down`} disabled={i === layout[line].length - 1} onClick={() => void save(moveItem(layout, v, 'down'))} />}
              </div>
            )
          })}
        </div>
      ))}
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
