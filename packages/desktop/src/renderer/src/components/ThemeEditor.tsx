import { CUSTOM_THEME_LIMIT, THEMES, THEME_TOKENS, exportTheme, freeThemeId, parseThemeImport, quickTokens, slugFromName, themeCssBlocked, themeFromCustom, toHex, type CustomTheme, type ThemeToken } from '@boathouse/protocol'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { Button, Combobox, Dialog, Field, Segmented, Tip, askConfirm } from '../ui'
import { setThemePreview } from '../lib/appearance'
import { inspectElement, type Found } from '../lib/themeInspect'
import { openThemeEditor } from '../lib/themeEditor'
import { t } from '../../../shared/i18n'
import { BLACK } from '../lib/artColors'
import './theme-editor.css'

// T3's editor groups its colour roles; these are Tabs' tokens under the same four headings plus syntax.
const GROUPS: { title: string; tokens: ThemeToken[] }[] = [
  { get title() { return t('Foundation') }, tokens: ['bg', 'surface', 'surface2', 'surfaceHover', 'border', 'borderStrong', 'codeBg'] },
  { get title() { return t('Text') }, tokens: ['text', 'text2', 'text3'] },
  { get title() { return t('Brand') }, tokens: ['accent', 'accentHover', 'accentFg'] },
  { get title() { return t('Status') }, tokens: ['ok', 'warn', 'bad', 'info'] },
  { get title() { return t('Code') }, tokens: ['synKeyword', 'synString', 'synComment', 'synNumber'] },
]
const LABEL: Record<ThemeToken, string> = {
  bg: 'Background', surface: 'Panel', surface2: 'Card', surfaceHover: 'Hover', border: 'Border', borderStrong: 'Control border', codeBg: 'Code background',
  text: 'Text', text2: 'Secondary text', text3: 'Muted text', accent: 'Accent', accentHover: 'Accent hover', accentFg: 'Text on accent',
  ok: 'Success', warn: 'Warning', bad: 'Error', info: 'Info', synKeyword: 'Keyword', synString: 'String', synComment: 'Comment', synNumber: 'Number',
}
const HEX = /^#[0-9a-f]{6}$/i
const fresh = (list: CustomTheme[]): CustomTheme => ({ id: freeThemeId('My theme', list.map((c) => c.id)), label: t('My theme'), base: 'dark', t: {} })

/** Download text as a file (the export button): a Blob link, nothing leaves the machine. */
function saveText(name: string, text: string): void {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
export const exportName = (c: CustomTheme): string => `${slugFromName(c.label)}.theme.json`
export const downloadTheme = (c: CustomTheme): void => saveText(exportName(c), exportTheme(c))

/**
 * The "Create theme" side editor: name, base, two-colour quick mode or per-token colours with a filter, per-theme CSS, live preview on the whole app
 * (setThemePreview) and Inspect, which names the tokens behind any element you click. Closing without Save drops the preview.
 */
export function ThemeEditor({ id, themes, onSave, onClose }: { id: string; themes: CustomTheme[]; onSave: (next: CustomTheme[], saved: CustomTheme) => void; onClose: () => void }) {
  const existing = themes.find((c) => c.id === id)
  const [draft, setDraft] = useState<CustomTheme>(() => existing ?? fresh(themes))
  const [mode, setMode] = useState<'quick' | 'advanced'>('quick')
  const [qBg, setQBg] = useState(() => themeFromCustom(draft).t.bg)
  const [qAccent, setQAccent] = useState(() => themeFromCustom(draft).t.accent)
  const [filter, setFilter] = useState('')
  const [inspecting, setInspecting] = useState(false)
  const [found, setFound] = useState<Found[] | null>(null)
  const [hot, setHot] = useState<ThemeToken | null>(null)
  const panel = useRef<HTMLElement>(null)
  const def = useMemo(() => themeFromCustom(draft), [draft])
  const cssWhy = draft.css ? themeCssBlocked(draft.css) : null
  const nameTaken = themes.some((c) => c.id !== draft.id && c.label.trim().toLowerCase() === draft.label.trim().toLowerCase())

  useEffect(() => { setThemePreview(draft); return undefined }, [draft])
  useEffect(() => () => setThemePreview(null), [])
  useEffect(() => { const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); if (inspecting) setInspecting(false); else onClose() } }; document.addEventListener('keydown', k, true); return () => document.removeEventListener('keydown', k, true) }, [inspecting, onClose])

  // Inspect: while on, a click anywhere outside the editor is swallowed and names the tokens behind that element.
  useEffect(() => {
    if (!inspecting) return
    const outside = (e: Event): Element | null => { const el = e.target as Element | null; return el && !panel.current?.contains(el) ? el : null }
    const click = (e: MouseEvent): void => {
      const el = outside(e)
      if (!el) return
      e.preventDefault(); e.stopPropagation()
      const r = inspectElement(el, def.t)
      setFound(r); setInspecting(false)
      if (r[0]) { setMode('advanced'); setFilter(''); setHot(r[0].token) }
    }
    const swallow = (e: Event): void => { if (outside(e)) { e.preventDefault(); e.stopPropagation() } }
    document.addEventListener('click', click, true)
    document.addEventListener('pointerdown', swallow, true)
    document.addEventListener('mousedown', swallow, true)
    document.body.classList.add('theme-inspecting')
    return () => { document.removeEventListener('click', click, true); document.removeEventListener('pointerdown', swallow, true); document.removeEventListener('mousedown', swallow, true); document.body.classList.remove('theme-inspecting') }
  }, [inspecting, def])
  useEffect(() => { if (hot) panel.current?.querySelector(`[data-token="${hot}"]`)?.scrollIntoView({ block: 'center' }) }, [hot, mode])

  const set = (k: ThemeToken, v: string): void => setDraft((d) => ({ ...d, t: { ...d.t, [k]: v.toLowerCase() } }))
  const quick = (bg: string, accent: string): void => setDraft((d) => ({ ...d, t: { ...d.t, ...quickTokens(d.base, bg, accent) } }))
  const q = filter.trim().toLowerCase()
  const shown = (k: ThemeToken): boolean => !q || LABEL[k].toLowerCase().includes(q) || k.toLowerCase().includes(q)
  const startOptions = THEMES.filter((t) => t.base === draft.base)
  const save = (): void => {
    const saved = { ...draft, label: draft.label.trim(), css: draft.css?.trim() ? draft.css : undefined }
    if (!saved.css) delete saved.css
    if (saved.source?.kind === 'env') delete saved.source // an edit is the owner's own: `tabs theme set` never overwrites it
    onSave(existing ? themes.map((c) => (c.id === saved.id ? saved : c)) : [...themes, saved], saved)
  }
  const canSave = draft.label.trim().length > 0 && !nameTaken && !cssWhy && (existing !== undefined || themes.length < CUSTOM_THEME_LIMIT)

  return createPortal(
    <aside ref={panel} className="theme-editor g-surface xl" role="complementary" aria-label={existing ? t('Edit theme') : t('Create theme')}>
      <header className="te-head">
        <h2>{existing ? t('Edit theme') : t('Create theme')}</h2>
        <Button variant="ghost" size="sm" icon="x" aria-label={t('Close')} onClick={onClose} />
      </header>
      <div className="te-body">
        <Field label={t('Name')} error={nameTaken ? 'Another theme has this name' : undefined}>{(fid) => <input id={fid} className="input" value={draft.label} maxLength={48} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />}</Field>
        <Field label={t('Light or dark')}>
          <Segmented<string> label={t('Light or dark')} value={draft.base} options={[{ value: 'light', label: t('Light') }, { value: 'dark', label: t('Dark') }]} onChange={(v) => setDraft({ ...draft, base: v as 'light' | 'dark', from: undefined })} />
        </Field>
        <Field label={t('Start from')}><Combobox label={t('Start from')} value={THEMES.find((t) => t.id === draft.from)?.label ?? `Tabs ${draft.base === 'dark' ? 'Dark' : 'Light'}`} options={startOptions.map((t) => t.label)} onChange={(v) => { const t = startOptions.find((x) => x.label === v); if (t) setDraft({ ...draft, from: t.id }) }} /></Field>
        <Segmented<string> label={t('Colours')} value={mode} options={[{ value: 'quick', label: t('Quick') }, { value: 'advanced', label: t('Advanced') }]} onChange={(v) => setMode(v as 'quick' | 'advanced')} />
        <div className="te-inspect">
          <Button variant="secondary" size="sm" icon="pick" onClick={() => { setFound(null); setInspecting((v) => !v) }}>{inspecting ? t('Click an element, Esc cancels') : t('Inspect')}</Button>
          {found && <span className="hint" role="status">{found.length ? found.map((f) => `${LABEL[f.token]} (${f.paint})`).join(', ') : t('No theme colour paints that element.')}</span>}
        </div>
        {mode === 'quick' ? (
          <div className="te-quick">
            <Field label={t('Background')}><ColorRow value={qBg} label={t('Background')} onChange={(v) => { setQBg(v); quick(v, qAccent) }} /></Field>
            <Field label={t('Accent')}><ColorRow value={qAccent} label={t('Accent')} onChange={(v) => { setQAccent(v); quick(qBg, v) }} /></Field>
            <p className="hint">{t('The other colours are derived from these two. Switch to Advanced to set each one.')}</p>
          </div>
        ) : (
          <>
            <Field label={t('Filter colours')}>{(fid) => <input id={fid} className="input" type="search" value={filter} placeholder={t('Filter colours')} onChange={(e) => setFilter(e.target.value)} />}</Field>
            {GROUPS.map((g) => g.tokens.some(shown) && (
              <section key={g.title} className="te-group"><h3>{g.title}</h3>
                {g.tokens.filter(shown).map((k) => <div key={k} data-token={k} className={'te-row' + (hot === k ? ' hot' : '')}><span>{LABEL[k]}</span><ColorRow value={def.t[k]} label={LABEL[k]} onChange={(v) => set(k, v)} /></div>)}
              </section>
            ))}
          </>
        )}
        <Field label={t('Custom CSS')} error={cssWhy}>{(fid) => <textarea id={fid} className="textarea te-css" rows={6} spellCheck={false} value={draft.css ?? ''} placeholder={t('.dark [data-slot] { }')} onChange={(e) => setDraft({ ...draft, css: e.target.value })} />}</Field>
        <p className="hint">{t('Applies only with this theme, after the app\'s styles. No @import, image-set() or url() except data: and #id. If it hides the UI, press ⌘⌥⇧R to return to a built-in theme.')}</p>
      </div>
      <footer className="te-foot">
        <Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>
        <Button variant="primary" disabled={!canSave} onClick={save}>{t('Save')}</Button>
      </footer>
    </aside>,
    document.body,
  )
}

/** A hex field with a native colour swatch; only a complete #rrggbb is accepted, anything else is ignored until it is. */
function ColorRow({ value, label, onChange }: { value: string; label: string; onChange: (hex: string) => void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <span className="te-color">
      <input type="color" aria-label={`${label} colour`} value={HEX.test(value) ? value : BLACK} onChange={(e) => onChange(e.target.value)} />
      <input className="input" aria-label={`${label} hex`} value={text} spellCheck={false} maxLength={9} onChange={(e) => { setText(e.target.value); const h = toHex(e.target.value); if (h && /^#?[0-9a-f]{3,8}$/i.test(e.target.value.trim())) onChange(h) }} />
    </span>
  )
}

/** Paste or drop a T3 or VS Code theme file. A name that matches an installed theme asks: Update existing or Keep both. */
export function ThemeImportDialog({ themes, onDone, onClose }: { themes: CustomTheme[]; onDone: (next: CustomTheme[], added: CustomTheme) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const parsed = useMemo(() => (text.trim() ? parseThemeImport(text) : null), [text])
  const incoming = parsed && 'themes' in parsed ? parsed.themes : []
  const clash = incoming.filter((t) => themes.some((c) => c.id === t.id))
  const error = err ?? (parsed && 'error' in parsed ? parsed.error : null)
  const drop = async (e: DragEvent): Promise<void> => {
    e.preventDefault(); setOver(false)
    const f = e.dataTransfer.files[0]
    if (!f) return
    if (f.size > 256 * 1024) { setErr(`That file is ${Math.round(f.size / 1024)} KB. Theme files are only a few KB, so it was not read.`); return }
    setErr(null); setText(await f.text())
  }
  const apply = (update: boolean): void => {
    let next = [...themes], last = incoming[0]
    for (const t of incoming) {
      const i = next.findIndex((c) => c.id === t.id)
      if (i >= 0 && update) { next[i] = t; last = t } else { const n = { ...t, id: freeThemeId(t.label, next.map((c) => c.id)) }; if (i >= 0) n.label = `${t.label} (${next.filter((c) => c.label.startsWith(t.label)).length + 1})`; next = [...next, n]; last = n }
    }
    if (next.length > CUSTOM_THEME_LIMIT) { setErr(`You can keep ${CUSTOM_THEME_LIMIT} custom themes.`); return }
    onDone(next, last)
  }
  return (
    <Dialog title={t('Add theme')} size="md" onClose={onClose} footer={clash.length ? <><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="secondary" onClick={() => apply(false)}>{t('Keep both')}</Button><Button variant="primary" onClick={() => apply(true)}>{t('Update existing')}</Button></> : <><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!incoming.length} onClick={() => apply(false)}>{t('Add{v0}', { v0: incoming.length > 1 ? ` ${incoming.length} themes` : '' })}</Button></>}>
      <div className={'te-drop' + (over ? ' over' : '')} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
        <Field label={t('Theme JSON')} error={error}>{(fid) => <textarea id={fid} className="textarea te-css" rows={10} spellCheck={false} value={text} placeholder={t('Paste a T3 Code or VS Code theme, or drop a .json file here')} onChange={(e) => { setErr(null); setText(e.target.value) }} />}</Field>
      </div>
      {incoming.length > 0 && <p className="hint" role="status">{incoming.map((t) => `${t.label} (${t.base})`).join(', ')}{clash.length ? `. Already installed: ${clash.map((t) => t.label).join(', ')}.` : ''}{incoming.some((t) => t.t.synKeyword) ? t(' Includes code colours.') : ''}</p>}
    </Dialog>
  )
}

/** The list under the Appearance rows: every custom theme with Edit, Duplicate, Export and Remove, plus Create and Add. */
export function CustomThemeList({ themes, onChange, onImport }: { themes: CustomTheme[]; onChange: (next: CustomTheme[], pick?: CustomTheme) => void; onImport: () => void }) {
  const copy = (c: CustomTheme): void => { const n = { ...c, id: freeThemeId(`${c.label} copy`, themes.map((x) => x.id)), label: `${c.label} copy`.slice(0, 48) }; onChange([...themes, n]); openThemeEditor(n.id) }
  const remove = async (c: CustomTheme): Promise<void> => { if (await askConfirm({ title: `Remove ${c.label}?`, body: 'The theme is deleted. Export it first to keep a copy.', confirmLabel: t('Remove'), danger: true })) onChange(themes.filter((x) => x.id !== c.id)) }
  return (
    <div className="te-list">
      {themes.map((c) => (
        <div key={c.id} className="te-item"><span className="te-swatch" style={{ background: themeFromCustom(c).t.bg, borderColor: themeFromCustom(c).t.accent }} aria-hidden /><span className="te-name">{c.label}<span className="hint"> {c.base}{c.source?.kind === 'openvsx' ? ` · ${c.source.ext}` : c.source?.kind === 'env' ? t(' · published by this computer') : ''}</span></span>
          <Tip label={t('Edit')}><Button variant="ghost" size="sm" icon="edit" aria-label={`Edit ${c.label}`} onClick={() => openThemeEditor(c.id)} /></Tip>
          <Tip label={t('Duplicate')}><Button variant="ghost" size="sm" icon="copy" aria-label={`Duplicate ${c.label}`} onClick={() => copy(c)} /></Tip>
          <Tip label={t('Export JSON')}><Button variant="ghost" size="sm" icon="download" aria-label={`Export ${c.label}`} onClick={() => downloadTheme(c)} /></Tip>
          <Tip label={t('Remove')}><Button variant="ghost" size="sm" icon="trash" aria-label={`Remove ${c.label}`} onClick={() => void remove(c)} /></Tip>
        </div>
      ))}
      <div className="te-actions">
        <Button variant="secondary" size="sm" icon="plus" onClick={() => openThemeEditor('new')}>{t('Create theme')}</Button>
        <Button variant="secondary" size="sm" icon="upload" onClick={onImport}>{t('Add theme')}</Button>
      </div>
    </div>
  )
}
