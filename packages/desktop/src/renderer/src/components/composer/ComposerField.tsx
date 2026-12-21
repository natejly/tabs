import { forwardRef, Fragment, lazy, Suspense, useCallback, useRef, type ClipboardEvent, type KeyboardEvent, type Ref } from 'react'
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

  const plain = (
    <textarea
      ref={fx.wrap ? setEl : (ref as Ref<HTMLTextAreaElement>)} data-dictate aria-label={p.ariaLabel} aria-controls={p.ariaControls} aria-activedescendant={p.ariaActivedescendant} rows={1} value={p.value} disabled={p.disabled}
      maxLength={p.maxLength} data-editing={p.editing ? '' : undefined} placeholder={p.placeholder}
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
