import type { Editor } from '@tiptap/core'
import { NodeSelection } from '@tiptap/pm/state'
import { useEditorState } from '@tiptap/react'
import { BubbleMenu } from '@tiptap/react/menus'
import { useEffect, useRef, useState } from 'react'
import { useAskTarget } from '../../../components/viewer/SelectionBar'
import { Icon } from '../../../components/icons'
import { Button } from '../../../ui'
import { t } from '../../../../../shared/i18n'

/** A scheme-less link is a web address; `#anchor`, `/path`, `./rel` and `mailto:` are left as typed. */
export const normalizeHref = (s: string): string => { const t = s.trim(); return !t || /^([a-z][a-z0-9+.-]*:|#|\/|\.\.?\/)/i.test(t) ? t : `https://${t}` }

const keep = (e: React.MouseEvent) => e.preventDefault() // a press on the toolbar must not take the selection away from the text

function Tool({ label, on, onClick, children, icon }: { label: string; on?: boolean; onClick(): void; children?: React.ReactNode; icon?: 'code' | 'attach' }) {
  return <Button type="button" variant="ghost" size="sm" className={`icon ip-tool${on ? ' on' : ''}`} aria-label={label} tip={label} aria-pressed={on} icon={icon} onMouseDown={keep} onClick={onClick}>{children}</Button>
}

/** Floating toolbar on a text selection: marks, link (inline field), block type, and "Ask <Bot> about this". */
export function BubbleToolbar({ editor, agentId, linkOpen, setLinkOpen }: { editor: Editor; agentId?: string; linkOpen: boolean; setLinkOpen(v: boolean): void }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'), italic: e.isActive('italic'), strike: e.isActive('strike'), code: e.isActive('code'), link: e.isActive('link'),
      h1: e.isActive('heading', { level: 1 }), h2: e.isActive('heading', { level: 2 }), h3: e.isActive('heading', { level: 3 }), p: e.isActive('paragraph'),
      href: (e.getAttributes('link').href as string | undefined) ?? '',
    }),
  })
  const target = useAskTarget(agentId)
  const input = useRef<HTMLInputElement>(null)
  const [href, setHref] = useState('')
  const [sent, setSent] = useState(false)
  useEffect(() => { if (linkOpen) { setHref(s.href); setTimeout(() => input.current?.focus(), 0) } }, [linkOpen]) // eslint-disable-line react-hooks/exhaustive-deps -- seeded once per open
  const run = (f: (c: ReturnType<Editor['chain']>) => { run(): boolean }) => f(editor.chain().focus()).run()
  const close = () => { setLinkOpen(false); editor.commands.focus() }
  const apply = () => {
    const url = normalizeHref(href)
    if (url) editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run()
    else editor.chain().focus().extendMarkRange('link').unsetLink().run()
    setLinkOpen(false)
  }
  return (
    <BubbleMenu editor={editor} pluginKey="ipBubble" updateDelay={80} options={{ placement: 'top', offset: 8, flip: true, shift: { padding: 8 } }}
      shouldShow={({ editor: e, view, state, element }) => {
        if (state.selection.empty || state.selection instanceof NodeSelection || e.isActive('codeBlock')) return false
        return view.hasFocus() || element.contains(document.activeElement)
      }}>
      <div className="ip-bubble" role="toolbar" aria-label={t('Text formatting')}>
        {linkOpen ? (
          <div className="ip-link row gap">
            <input ref={input} className="input ip-link-input" aria-label={t('Link address')} placeholder={t('Paste or type a link')} value={href} onChange={(e) => setHref(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply() } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } }} />
            <Button type="button" size="sm" variant="primary" onClick={apply}>{t('Apply')}</Button>
            {s.link && <Button type="button" size="sm" variant="ghost" onClick={() => { editor.chain().focus().extendMarkRange('link').unsetLink().run(); setLinkOpen(false) }}>{t('Remove')}</Button>}
          </div>
        ) : (
          <>
            <div className="ip-group" role="group" aria-label={t('Block type')}>
              <Tool label={t('Text')} on={s.p} onClick={() => run((c) => c.setParagraph())}>T</Tool>
              <Tool label={t('Heading 1')} on={s.h1} onClick={() => run((c) => c.toggleHeading({ level: 1 }))}>H1</Tool>
              <Tool label={t('Heading 2')} on={s.h2} onClick={() => run((c) => c.toggleHeading({ level: 2 }))}>H2</Tool>
              <Tool label={t('Heading 3')} on={s.h3} onClick={() => run((c) => c.toggleHeading({ level: 3 }))}>H3</Tool>
            </div>
            <div className="ip-group" role="group" aria-label={t('Format')}>
              <Tool label={t('Bold')} on={s.bold} onClick={() => run((c) => c.toggleBold())}><b>B</b></Tool>
              <Tool label={t('Italic')} on={s.italic} onClick={() => run((c) => c.toggleItalic())}><i>I</i></Tool>
              <Tool label={t('Strikethrough')} on={s.strike} onClick={() => run((c) => c.toggleStrike())}><s>S</s></Tool>
              <Tool label={t('Code')} on={s.code} onClick={() => run((c) => c.toggleCode())} icon="code" />
              <Tool label={t('Link')} on={s.link} onClick={() => setLinkOpen(true)} icon="attach" />
            </div>
            {target && (
              <Button type="button" size="sm" variant="ghost" className="ip-ask" onMouseDown={keep} onClick={() => {
                const { from, to } = editor.state.selection
                target.ask(editor.state.doc.textBetween(from, to, '\n'))
                setSent(true); setTimeout(() => setSent(false), 900)
              }}><Icon name="sparkle" size={13} /> {sent ? t('Added to chat') : `Ask ${target.bot.name}`}</Button>
            )}
          </>
        )}
      </div>
    </BubbleMenu>
  )
}

const T = ({ label, onClick, danger }: { label: string; onClick(): void; danger?: boolean }) => <Button type="button" size="sm" variant={danger ? 'danger' : 'ghost'} onMouseDown={keep} onClick={onClick}>{label}</Button>

/** Row and column controls while the caret is in a table. */
export function TableToolbar({ editor }: { editor: Editor }) {
  const cmd = (f: (c: ReturnType<Editor['chain']>) => { run(): boolean }) => () => f(editor.chain().focus()).run()
  return (
    <BubbleMenu editor={editor} pluginKey="ipTable" updateDelay={80} options={{ placement: 'right-start', offset: 8, flip: true, shift: { padding: 8 } }}
      shouldShow={({ editor: e, view, element }) => e.isActive('table') && (view.hasFocus() || element.contains(document.activeElement))}
      getReferencedVirtualElement={() => {
        const n = editor.view.domAtPos(editor.state.selection.from).node
        const t = (n instanceof Element ? n : n.parentElement)?.closest('table')
        return t ? { getBoundingClientRect: () => t.getBoundingClientRect(), getClientRects: () => t.getClientRects() } : null
      }}>
      <div className="ip-bubble ip-tablebar" role="toolbar" aria-label={t('Table')}>
        <T label={t('Row above')} onClick={cmd((c) => c.addRowBefore())} />
        <T label={t('Row below')} onClick={cmd((c) => c.addRowAfter())} />
        <T label={t('Column left')} onClick={cmd((c) => c.addColumnBefore())} />
        <T label={t('Column right')} onClick={cmd((c) => c.addColumnAfter())} />
        <span className="ip-sep" aria-hidden />
        <T label={t('Delete row')} onClick={cmd((c) => c.deleteRow())} />
        <T label={t('Delete column')} onClick={cmd((c) => c.deleteColumn())} />
        <T label={t('Delete table')} danger onClick={cmd((c) => c.deleteTable())} />
      </div>
    </BubbleMenu>
  )
}
