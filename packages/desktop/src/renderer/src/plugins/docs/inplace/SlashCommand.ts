import { Extension, type Editor, type Range } from '@tiptap/core'
import { PluginKey } from '@tiptap/pm/state'
import { ReactRenderer } from '@tiptap/react'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import { SlashList, type SlashListHandle } from './SlashList'
import { filterSlash, type SlashId, type SlashItem } from './slash'

export interface SlashHooks { pickImage(): void; uploadImage(): void }

const LIFTS: SlashId[] = ['text', 'h1', 'h2', 'h3', 'quote', 'code', 'table', 'divider']

/** Replace the typed "/query" with the chosen block. */
export function runSlash(editor: Editor, range: Range, id: SlashId, hooks: SlashHooks): void {
  editor.chain().focus().deleteRange(range).run()
  // A list item holds only a paragraph and nested blocks: a heading, quote, code, table or rule replaces the item, so lift it out of its list(s) first.
  if (LIFTS.includes(id)) for (let i = 0; i < 8; i++) { const t = editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null; if (!t || !editor.commands.liftListItem(t)) break }
  const c = editor.chain().focus()
  switch (id) {
    case 'text': c.setParagraph().run(); break
    case 'h1': c.setHeading({ level: 1 }).run(); break
    case 'h2': c.setHeading({ level: 2 }).run(); break
    case 'h3': c.setHeading({ level: 3 }).run(); break
    case 'ul': c.toggleBulletList().run(); break
    case 'ol': c.toggleOrderedList().run(); break
    case 'todo': c.toggleTaskList().run(); break
    case 'quote': c.toggleBlockquote().run(); break
    case 'code': c.setCodeBlock().run(); break
    case 'table': c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); break
    case 'divider': c.setHorizontalRule().run(); break
    case 'image-library': hooks.pickImage(); break
    case 'image-upload': hooks.uploadImage(); break
  }
}

export const slashKey = new PluginKey('ipSlash')
const key = slashKey

export const SlashCommand = Extension.create<{ hooks: () => SlashHooks }>({
  name: 'ipSlashCommand',
  addOptions() { return { hooks: () => ({ pickImage() {}, uploadImage() {} }) } },
  addProseMirrorPlugins() {
    return [Suggestion<SlashItem, SlashItem>({
      editor: this.editor,
      pluginKey: key,
      char: '/',
      decorationClass: 'ip-slash-query', // the default, "suggestion", is the approval card's class in styles.css
      // Not inside code (a path or a fence's content) or a raw block.
      // A table cell is one paragraph of text: no blocks there either.
      allow: ({ state, range }) => {
        const $f = state.doc.resolve(range.from)
        for (let d = $f.depth; d > 0; d--) if ($f.node(d).type.name === 'tableCell' || $f.node(d).type.name === 'tableHeader') return false
        return !$f.parent.type.spec.code && $f.parent.type.name !== 'rawBlock'
      },
      items: ({ query }) => filterSlash(query),
      command: ({ editor, range, props }) => runSlash(editor, range, props.id, this.options.hooks()),
      render: () => {
        let comp: ReactRenderer<SlashListHandle> | null = null
        const place = (p: SuggestionProps<SlashItem, SlashItem>) => {
          const r = p.clientRect?.()
          const el = comp?.element as HTMLElement | undefined
          if (!r || !el) return
          el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 300))}px`
          // Open on the side with more room and cap the list to it, so it is never cut off.
          const roomBelow = window.innerHeight - r.bottom - 14, roomAbove = r.top - 14
          const natural = (el.firstElementChild as HTMLElement | null)?.scrollHeight ?? 280
          const flip = natural > roomBelow && roomAbove > roomBelow
          const max = Math.max(120, Math.min(320, flip ? roomAbove : roomBelow))
          el.style.setProperty('--ip-slash-max', `${max}px`)
          const h = Math.min(natural + 8, max)
          el.style.top = `${flip ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`
        }
        return {
          onStart(p) {
            comp = new ReactRenderer(SlashList, { props: { items: p.items, command: p.command }, editor: p.editor })
            const el = comp.element as HTMLElement
            el.className = 'ip-slash-host'
            document.body.appendChild(el)
            place(p)
            requestAnimationFrame(() => place(p)) // the list has its height only after it renders
          },
          onUpdate(p) { comp?.updateProps({ items: p.items, command: p.command }); place(p) },
          onKeyDown: ({ event }) => comp?.ref?.onKeyDown(event) ?? false,
          onExit() { comp?.element.remove(); comp?.destroy(); comp = null },
        }
      },
    })]
  },
})
