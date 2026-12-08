import { Extension, type AnyExtension } from '@tiptap/core'
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import Placeholder from '@tiptap/extension-placeholder'
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table'
import { TaskItem } from '@tiptap/extension-task-item'
import { TaskList } from '@tiptap/extension-task-list'
import { ReactNodeViewRenderer } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { BlockMathBase, InlineMathBase, InplaceCode, InplaceImage, RawBlockBase, sourceAttrsExtension } from '../../../lib/mdInplace/schema'
import { CodeBlockView } from './CodeBlockView'
import { FindExtension } from './find'
import { ImageView } from './ImageView'
import { BlockMathView, InlineMathView } from './MathView'
import { RawBlockView } from './RawBlockView'
import { SlashCommand, type SlashHooks } from './SlashCommand'
import { lowlight } from './lowlight'

export interface Hooks extends SlashHooks { openLink(): void }

/** Mod-k opens the bubble toolbar's link field. */
const Keys = (hooks: () => Hooks) => Extension.create({
  name: 'ipKeys',
  addKeyboardShortcuts() { return { 'Mod-k': () => { if (this.editor.state.selection.empty && !this.editor.isActive('link')) return false; hooks().openLink(); return true } } },
})

/** Everything the in-place editor knows: StarterKit's markdown-shaped nodes plus tasks, tables, images, highlighted code and the raw block. */
export function buildExtensions(hooks: () => Hooks): AnyExtension[] {
  return [
    sourceAttrsExtension,
    InplaceCode,
    StarterKit.configure({
      codeBlock: false,
      code: false, // InplaceCode: StarterKit's excludes other marks, so a bold or linked code span would not validate
      underline: false, // markdown has no underline
      trailingNode: false, // would add an empty paragraph the file never had
      link: { openOnClick: false, autolink: true, linkOnPaste: true, defaultProtocol: 'https' },
    }),
    CodeBlockLowlight.extend({ addNodeView() { return ReactNodeViewRenderer(CodeBlockView) } }).configure({ lowlight, defaultLanguage: null }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader.extend({ content: 'paragraph' }), // a markdown cell is one line of inline text: no lists or blocks inside
    TableCell.extend({ content: 'paragraph' }),
    InplaceImage.extend({ addNodeView() { return ReactNodeViewRenderer(ImageView) } }),
    RawBlockBase.extend({ addNodeView() { return ReactNodeViewRenderer(RawBlockView) } }),
    InlineMathBase.extend({ addNodeView() { return ReactNodeViewRenderer(InlineMathView, { as: 'span' }) } }),
    BlockMathBase.extend({ addNodeView() { return ReactNodeViewRenderer(BlockMathView) } }),
    Placeholder.configure({ placeholder: ({ node }) => (node.type.name === 'paragraph' ? "Type '/' for commands" : ''), showOnlyCurrent: true }),
    SlashCommand.configure({ hooks }),
    FindExtension,
    Keys(hooks),
  ]
}
