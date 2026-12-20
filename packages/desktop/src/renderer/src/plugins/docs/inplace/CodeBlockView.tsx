import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { Combobox } from '../../../ui/index'
import { LANGUAGES, normalizeLang } from './languages'
import { t } from '../../../../../shared/i18n'

const PLAIN = 'text'
const OPTIONS = [{ value: PLAIN, get label() { return t('Plain text') } }, ...LANGUAGES.map((l) => ({ value: l.id, label: l.label }))]

/** A fence as the viewer draws it (.codeblock) with a language picker in its header. The code itself is the editable content. */
export function CodeBlockView({ node, updateAttributes }: NodeViewProps) {
  const raw = (node.attrs.language as string | null) ?? ''
  const lang = normalizeLang(raw) || PLAIN
  // A language the list does not know (`mermaid`, `jsonc`) stays selectable as written, so opening a doc never rewrites it.
  const options = OPTIONS.some((o) => o.value === lang) ? OPTIONS : [...OPTIONS, { value: lang, label: raw }]
  return (
    <NodeViewWrapper className="codeblock ip-code">
      <div className="codeblock-head" contentEditable={false}>
        <Combobox label={t('Code language')} className="ip-lang" value={lang} options={options} onChange={(v) => updateAttributes({ language: v === PLAIN ? null : v })} />
      </div>
      <pre spellCheck={false}><NodeViewContent as={'code' as 'div'} /></pre>
    </NodeViewWrapper>
  )
}
