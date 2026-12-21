import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { applyFormat, parseBody, shortcutFormat, type Format, type Inline } from '../../lib/composer'
import { t } from '../../../../shared/i18n'

const TOOLS: { kind: Format; label: string; title: string; cls?: string }[] = [
  { kind: 'bold', label: 'B', get title() { return t('Bold') }, cls: 'b' },
  { kind: 'italic', label: 'I', get title() { return t('Italic') }, cls: 'i' },
  { kind: 'link', get label() { return t('Link') }, get title() { return t('Link') } },
  { kind: 'list', get label() { return t('List') }, get title() { return t('Bulleted list') } },
]
const mod = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+'
const KEY: Record<Format, string> = { bold: 'B', italic: 'I', link: 'K', list: '' }

const inline = (xs: Inline[]): ReactNode => xs.map((x, i) => x.t === 'text' ? <Fragment key={i}>{x.v}</Fragment> : x.t === 'b' ? <strong key={i}>{inline(x.c)}</strong> : x.t === 'i' ? <em key={i}>{inline(x.c)}</em> : <span key={i} className="cmp-link" title={x.href}>{x.v}</span>)

/** Read-only preview of the markdown-light source as React elements (text nodes only; links show their real URL on hover and do not navigate). */
function Preview({ value }: { value: string }) {
  return <div className="cmp-preview" aria-label={t('Preview')}>{parseBody(value).map((b, i) => b.t === 'p' ? <p key={i}>{inline(b.c)}</p> : <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>)}</div>
}

/** Auto-growing textarea with a small markdown-light toolbar (the server renders **bold**, *italic*, [text](https://..) and "- " lists). */
export function BodyEditor({ value, onChange, readOnly }: { value: string; onChange(v: string): void; readOnly?: boolean }) {
  const ta = useRef<HTMLTextAreaElement>(null)
  const [preview, setPreview] = useState(false)
  const sel = useRef<{ start: number; end: number } | null>(null)
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight + 2, 420)}px`
    if (sel.current) { el.setSelectionRange(sel.current.start, sel.current.end); sel.current = null }
  }, [value])
  const format = (kind: Format) => {
    const el = ta.current
    if (!el) return
    const r = applyFormat(value, el.selectionStart, el.selectionEnd, kind)
    sel.current = { start: r.start, end: r.end }
    onChange(r.value)
    el.focus()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
      const f = shortcutFormat(e.key)
      if (f) { e.preventDefault(); format(f) }
    }
  }
  return (
    <div className="cmp-body-wrap">
      {!readOnly && (
        <div className="cmp-toolbar" role="toolbar" aria-label={t('Formatting')}>
          {TOOLS.map((t) => (
            <button key={t.kind} type="button" className={`cmp-tool${t.cls ? ` ${t.cls}` : ''}`} title={`${t.title}${KEY[t.kind] ? ` (${mod}${KEY[t.kind]})` : ''}`} aria-label={t.title} onMouseDown={(e) => e.preventDefault()} onClick={() => format(t.kind)}>{t.label}</button>
          ))}
          <button type="button" className="cmp-tool" aria-pressed={preview} title={t('Preview how it will look')} onMouseDown={(e) => e.preventDefault()} onClick={() => setPreview((x) => !x)}>{t('Preview')}</button>
        </div>
      )}
      {preview && !readOnly && <Preview value={value} />}
      <textarea style={preview && !readOnly ? { display: 'none' } : undefined} ref={ta} className="cmp-input cmp-body" aria-label={t('Message body')} rows={5} maxLength={20000} value={value} readOnly={readOnly} placeholder={t('Write your message')} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
    </div>
  )
}
