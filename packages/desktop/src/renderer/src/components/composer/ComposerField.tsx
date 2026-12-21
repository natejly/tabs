import { forwardRef, Fragment, lazy, Suspense, useCallback, useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react'
import { fitPlaceholder } from './fitPlaceholder'
import { fieldInput, fieldKeyDown, useAttachControllers, useFieldExtensions } from '../../lib/fieldExtensions'

/** What the hosts use of the box, shared by the plain textarea and the rich editor. */
export type FieldHandle = Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd' | 'setSelectionRange' | 'focus' | 'blur' | 'offsetParent'>

/** A flag the host reads now, or a getter for state that changes without a render. */
export type FieldFlag = boolean | (() => boolean)
const read = (f?: FieldFlag) => (typeof f === 'function' ? f() : !!f)

export interface FieldProps {
  /** The rich-text composer switch (Settings > Chat). Off is the plain textarea, untouched. */
  rich: boolean
  value: string
  /** The text changed (typed, pasted, cut); `caret` is where the caret ended up. */
  onText: (value: string, caret: number) => void
  onCaret: (caret: number) => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  onPaste: (e: ClipboardEvent<HTMLElement>) => void
  onFocus?: () => void
  ariaLabel: string
  ariaControls?: string
  ariaActivedescendant?: string
  placeholder?: string
  /** The leading part of the placeholder ("Message <name>") that fitting never shortens. */
  placeholderKeep?: string
  disabled?: boolean
  maxLength?: number
  editing?: boolean
  /** Which composer this is (`composer`, `coding-composer`), for plugins that extend fields. Default `composer`. */
  surface?: string
  /** A popup (slash, mention) is open over the box. */
  pickerOpen?: FieldFlag
  /** Dictation is writing into this box. */
  dictating?: FieldFlag
  agentId?: string
}

const RichField = lazy(() => import('./RichField'))

/** The composer's text box for both composers: a plain textarea, or the live-Markdown editor when the owner turned it on. */
export const ComposerField = forwardRef<FieldHandle, FieldProps>(function ComposerField({ rich, surface, pickerOpen, dictating, agentId, ...p }, ref) {
  const fx = useFieldExtensions({
    surface: surface ?? 'composer', kind: rich ? 'cm' : 'textarea', agentId,
    pickerOpen: () => read(pickerOpen), dictating: () => read(dictating),
  })
  const el = useRef<HTMLTextAreaElement | null>(null)
  const setEl = useCallback((node: HTMLTextAreaElement | null) => {
    el.current = node
    if (typeof ref === 'function') ref(node as unknown as FieldHandle | null)
    else if (ref) ref.current = node as unknown as FieldHandle | null
  }, [ref])
  useAttachControllers(fx.textarea, el)
  // A textarea placeholder cannot take text-overflow, so a hint wider than the box would clip mid-word: cut it to what fits and end with an ellipsis.
  const [fit, setFit] = useState<string | undefined>()
  useEffect(() => {
    const n = el.current
    const full = p.placeholder
    if (!n || !full) { setFit(undefined); return }
    const run = () => {
      const cs = getComputedStyle(n)
      const room = n.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx || room <= 0) return setFit(undefined)
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      setFit(fitPlaceholder(full, room, (s) => ctx.measureText(s).width, p.placeholderKeep))
    }
    run()
    const ro = new ResizeObserver(run)
    ro.observe(n)
    return () => ro.disconnect()
  }, [p.placeholder, p.placeholderKeep, rich])

  const plain = (
    <textarea
      ref={setEl} data-dictate aria-label={p.ariaLabel} aria-controls={p.ariaControls} aria-activedescendant={p.ariaActivedescendant} rows={1} value={p.value} disabled={p.disabled}
      aria-description={fit && p.placeholder ? p.placeholder : undefined}
      maxLength={p.maxLength} data-editing={p.editing ? '' : undefined} placeholder={fit ?? p.placeholder}
      onChange={(e) => { fieldInput(fx.textarea, e); p.onText(e.target.value, e.target.selectionStart) }}
      onSelect={(e) => p.onCaret(e.currentTarget.selectionStart)}
      onFocus={p.onFocus} onPaste={p.onPaste}
      onKeyDown={fx.textarea.length ? (e) => { if (!fieldKeyDown(fx.textarea, e)) p.onKeyDown(e) } : p.onKeyDown}
    />
  )
  if (rich) return <Suspense fallback={plain}><RichField {...p} extensions={fx.cm} ref={ref} /></Suspense>
  if (!fx.wrap) return plain
  return <div className="field-wrap">{plain}{fx.textarea.map((c, i) => <Fragment key={i}>{c.overlay()}</Fragment>)}</div>
})
