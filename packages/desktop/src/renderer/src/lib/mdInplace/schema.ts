// Tiptap pieces the markdown <-> PM layer depends on. No React/DOM here so node tests can build a headless schema from them.
import { Extension, Mark, Node, markInputRule } from '@tiptap/core'
import Image from '@tiptap/extension-image'

/** Top-level block node names that carry the source-fidelity attrs. */
export const SOURCE_BLOCK_TYPES = [
  'paragraph', 'heading', 'blockquote', 'bulletList', 'orderedList', 'taskList', 'codeBlock', 'horizontalRule', 'table', 'rawBlock',
]

/** _src/_sig/_gap on every top-level block; not rendered, and not copied to the new half when a block splits. */
export const sourceAttrsExtension = Extension.create({
  name: 'mdSourceAttrs',
  addGlobalAttributes() {
    const a = { default: null, rendered: false, keepOnSplit: false }
    return [{ types: SOURCE_BLOCK_TYPES, attributes: { _src: a, _sig: a, _gap: a } }]
  },
})

/** Block for anything that can't round-trip as rich text; `source` is the markdown shown and emitted verbatim. Extend with a NodeView. */
export const RawBlockBase = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() { return { source: { default: '' } } },
  parseHTML() {
    return [{ tag: 'div[data-raw-block]', getAttrs: (el) => ({ source: (el as HTMLElement).getAttribute('data-source') ?? '' }) }]
  },
  renderHTML({ node }) { return ['div', { 'data-raw-block': '', 'data-source': node.attrs.source }] },
})

/** Markdown images live inside paragraphs (and links), so the image node must be inline. */
export const InplaceImage = Image.configure({ inline: true })

/**
 * Inline code that may sit inside bold/italic/link (markdown has `[`x`](url)`); StarterKit's code mark excludes every other mark.
 * Use with `StarterKit.configure({ code: false })`.
 */
export const InplaceCode = Mark.create({
  name: 'code',
  excludes: '',
  code: true,
  inclusive: false,
  parseHTML() { return [{ tag: 'code' }] },
  renderHTML() { return ['code', 0] },
  addCommands() {
    return { toggleCode: () => ({ commands }) => commands.toggleMark(this.name) }
  },
  addKeyboardShortcuts() { return { 'Mod-e': () => this.editor.commands.toggleMark(this.name) } },
  addInputRules() { return [markInputRule({ find: /(^|[^`])`([^`]+)`(?!`)$/, type: this.type })] },
})
