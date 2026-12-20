import { forwardRef, lazy, Suspense, type ClipboardEvent, type KeyboardEvent, type Ref } from 'react'

/** What the hosts use of the box, shared by the plain textarea and the rich editor. */
export type FieldHandle = Pick<HTMLTextAreaElement, 'value' | 'selectionStart' | 'selectionEnd' | 'setSelectionRange' | 'focus' | 'blur' | 'offsetParent'>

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
}

const RichField = lazy(() => import('./RichField'))

/** The composer's text box for both composers: a plain textarea, or the live-Markdown editor when the owner turned it on. */
export const ComposerField = forwardRef<FieldHandle, FieldProps>(function ComposerField({ rich, ...p }, ref) {
  const plain = (
    <textarea
      ref={ref as Ref<HTMLTextAreaElement>} data-dictate aria-label={p.ariaLabel} aria-controls={p.ariaControls} aria-activedescendant={p.ariaActivedescendant} rows={1} value={p.value} disabled={p.disabled}
      maxLength={p.maxLength} data-editing={p.editing ? '' : undefined} placeholder={p.placeholder}
      onChange={(e) => p.onText(e.target.value, e.target.selectionStart)}
      onSelect={(e) => p.onCaret(e.currentTarget.selectionStart)}
      onFocus={p.onFocus} onPaste={p.onPaste} onKeyDown={p.onKeyDown}
    />
  )
  return rich ? <Suspense fallback={plain}><RichField {...p} ref={ref} /></Suspense> : plain
})
