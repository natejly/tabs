import { slashKey } from './SlashCommand'
import type { Editor } from '@tiptap/core'
import { EditorContent, useEditor } from '@tiptap/react'
import { DragHandle } from '@tiptap/extension-drag-handle-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { api, errText } from '../../../api'
import { EmbedCtx, type Embeds } from '../../../components/MdEmbed'
import { Button } from '../../../ui'
import { showError } from '../../../lib/toast'
import type { Shortcut } from '../../../lib/mdShortcuts'
import { buildExtensions } from './extensions'
import { findKey, findRanges } from './find'
import { ImagePicker } from './ImagePicker'
import { imageAlt, imageSrc } from './imagePaths'
import { docToMd, mdToDoc } from './md'
import { BubbleToolbar, TableToolbar } from './Toolbars'
import { t } from '../../../../../shared/i18n'

export interface LiveFind { q: string; idx: number; nav: number }
export interface LiveApi {
  /** Apply a format to the selection. */
  format(n: Shortcut): void
  /** Replace the current rendered match. */
  replaceCurrent(r: string): void
}

const SERIALIZE_MS = 150
const isImageFile = (f: File) => f.type.startsWith('image/')

/**
 * The Preview: the document is one rich page (Tiptap) and typing changes it directly. The markdown text stays the source of truth in the parent:
 * edits are serialized back (debounced; flushed on blur, Esc, Cmd+S and unmount) and reported through `onText`.
 * Opening a document never reports a change: only an actual edit whose markdown differs does.
 */
export default function InPlaceDoc({ text, onText, embeds, find, api: apiRef, onCount, onEsc, autoStart, agentId }: {
  /** An empty note opens with the caret in it (a just-created note). */
  autoStart?: boolean
  text: string; onText(t: string): void; embeds?: Embeds
  find?: LiveFind; api?: MutableRefObject<LiveApi | null>; onCount?(n: number): void
  /** Esc: the owner is done for now. */
  onEsc?(): void
  /** The Bot "Ask about this" goes to. */
  agentId?: string
}) {
  const init = useMemo(() => mdToDoc(text), []) // eslint-disable-line react-hooks/exhaustive-deps -- parsed once; later changes come through the effect below
  const meta = useRef(init.meta)
  const cur = useRef(text) // the markdown the editor and the parent last agreed on
  const pending = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  const cb = useRef({ onText, onEsc, embeds })
  cb.current = { onText, onEsc, embeds }
  const [linkOpen, setLinkOpen] = useState(false)
  const [picking, setPicking] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const edRef = useRef<Editor | null>(null)

  const flush = useCallback(() => {
    clearTimeout(timer.current)
    const ed = edRef.current
    if (!pending.current || !ed || ed.isDestroyed) return
    pending.current = false
    let md: string
    try { md = docToMd(ed.getJSON(), meta.current) } catch (e) { console.error('in-place serialize failed', e); return }
    if (md === cur.current) return
    cur.current = md
    cb.current.onText(md)
  }, [])

  const insertImage = useCallback((src: string, alt: string) => { edRef.current?.chain().focus().setImage({ src, alt }).run() }, [])
  const upload = useCallback(async (files: File[]) => {
    const e = cb.current.embeds
    const imgs = files.filter(isImageFile)
    if (!imgs.length) return
    if (!e?.agentId) { showError('Images can only be added to a file in the Library.'); return }
    for (const f of imgs) {
      try {
        const r = await api.uploadFile(e.agentId, f, e.ownerKind, e.dir || undefined)
        insertImage(imageSrc(r.path ?? r.name, e.dir), imageAlt(r.name))
      } catch (err) { showError(`${f.name}: ${errText(err)}`) }
    }
  }, [insertImage])

  const hooks = useRef({ pickImage: () => setPicking(true), uploadImage: () => file.current?.click(), openLink: () => setLinkOpen(true) })
  const extensions = useMemo(() => buildExtensions(() => hooks.current), [])

  const editor = useEditor({
    extensions,
    content: init.doc,
    autofocus: autoStart && !text.trim() ? 'start' : false,
    editorProps: {
      attributes: { class: 'md ip-pm', 'aria-label': 'Document', 'aria-multiline': 'true' },
      /* an open slash menu takes Esc itself */ handleKeyDown: (v, e) => { if (e.key === 'Escape' && !(slashKey.getState(v.state) as { active?: boolean } | undefined)?.active) { flush(); cb.current.onEsc?.(); return true } return false },
      handlePaste: (_v, e) => { const f = [...(e.clipboardData?.files ?? [])]; if (f.some(isImageFile)) { e.preventDefault(); void upload(f); return true } return false },
      handleDrop: (_v, e) => { const f = [...(e.dataTransfer?.files ?? [])]; if (f.some(isImageFile)) { e.preventDefault(); void upload(f); return true } return false },
    },
    onUpdate: () => { pending.current = true; clearTimeout(timer.current); timer.current = setTimeout(flush, SERIALIZE_MS) },
    onBlur: () => flush(),
  })
  edRef.current = editor
  useLayoutEffect(() => () => { flush() }, [flush]) // leaving (a mode switch, closing the file) hands over what was typed

  // The text changed under us (the Bot wrote, Take theirs, replace all): parse it again.
  useEffect(() => {
    if (!editor || text === cur.current) return
    clearTimeout(timer.current)
    pending.current = false
    const m = mdToDoc(text)
    meta.current = m.meta
    cur.current = text
    // Not undoable: Cmd+Z after a reload must not bring the old text back as if the owner had typed it.
    editor.chain().setMeta('addToHistory', false).setContent(m.doc, { emitUpdate: false }).run()
  }, [text, editor])

  // Find: highlight matches in the page, report the count, scroll to the current one on navigation.
  const lastNav = useRef(-1)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const rs = findRanges(editor.state.doc, find?.q ?? '')
    const c = rs.length ? Math.min(find?.idx ?? 0, rs.length - 1) : -1
    editor.view.dispatch(editor.state.tr.setMeta(findKey, { q: find?.q ?? '', cur: c }).setMeta('addToHistory', false))
    onCount?.(rs.length)
    if (find && find.nav !== lastNav.current) {
      lastNav.current = find.nav
      const r = rs[c]
      if (r) { const n = editor.view.domAtPos(r.from).node; (n instanceof Element ? n : n.parentElement)?.scrollIntoView({ block: 'center' }) }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, text, find?.q, find?.idx, find?.nav])

  useEffect(() => {
    if (!apiRef || !editor) return
    apiRef.current = {
      format(n: Shortcut) {
        const c = editor.chain().focus()
        switch (n) {
          case 'bold': c.toggleBold().run(); break
          case 'italic': c.toggleItalic().run(); break
          case 'strike': c.toggleStrike().run(); break
          case 'code': c.toggleCode().run(); break
          case 'link': setLinkOpen(true); break
          case 'ol': c.toggleOrderedList().run(); break
          case 'ul': c.toggleBulletList().run(); break
          case 'quote': c.toggleBlockquote().run(); break
          default: c.toggleHeading({ level: Number(n.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6 }).run()
        }
      },
      replaceCurrent(r) {
        const rs = findRanges(editor.state.doc, find?.q ?? '')
        const m = rs[Math.min(find?.idx ?? 0, rs.length - 1)]
        if (m) editor.view.dispatch(editor.state.tr.insertText(r, m.from, m.to))
      },
    }
    return () => { apiRef.current = null }
  })

  // Cmd/Ctrl+S: hand the latest text up before FileEditor's own handler (a bubbling ancestor) ends the session.
  const addBelow = useRef<{ pos: number; node: { type: { name: string }; nodeSize: number } | null }>({ pos: 0, node: null })
  const insertBelow = () => {
    const { pos, node } = addBelow.current
    if (!editor || !node) return
    const at = pos + node.nodeSize
    const item = node.type.name === 'listItem' || node.type.name === 'taskItem'
    editor.chain().insertContentAt(at, item ? { type: node.type.name, content: [{ type: 'paragraph' }] } : { type: 'paragraph' }).focus(at + (item ? 2 : 1)).insertContent('/').run()
  }
  const tail = () => {
    if (!editor) return
    const last = editor.state.doc.lastChild
    if (last && (last.type.name !== 'paragraph' || last.content.size)) editor.chain().insertContentAt(editor.state.doc.content.size, { type: 'paragraph' }).focus('end').run()
    else editor.commands.focus('end')
  }

  return (
    <EmbedCtx.Provider value={embeds ?? null}>
      <div ref={root} className="lp viewer-doc ip" data-md-editor onKeyDownCapture={(e) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyS') flush() }}>
        {editor && <EditorContent editor={editor} className="ip-content" />}
        {editor && (
          <>
            <DragHandle editor={editor} nested className="ip-drag" onNodeChange={({ node, pos }) => { addBelow.current = { pos, node } }}>
              <Button type="button" variant="ghost" size="sm" className="icon ip-add" icon="plus" aria-label={t('Add a block below')} tip="Add a block below" onClick={insertBelow} />
              <span className="ip-grip" aria-label={t('Drag to move')} role="img">
                <svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden>{[2, 8, 14].flatMap((y) => [2, 8].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" />))}</svg>
              </span>
            </DragHandle>
            <BubbleToolbar editor={editor} agentId={agentId} linkOpen={linkOpen} setLinkOpen={setLinkOpen} />
            <TableToolbar editor={editor} />
          </>
        )}
        <div className="lp-fill" onClick={tail} />
        <input ref={file} type="file" accept="image/*" multiple hidden aria-label={t('Upload image')} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void upload(f) }} />
        {picking && <ImagePicker embeds={embeds} onClose={() => { setPicking(false); editor?.commands.focus() }} onPick={(path) => { setPicking(false); insertImage(imageSrc(path, embeds?.dir), imageAlt(path.split('/').pop() ?? path)) }} />}
      </div>
    </EmbedCtx.Provider>
  )
}
