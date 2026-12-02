import type { IconName } from '../../../components/icons'

export type SlashId = 'text' | 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'todo' | 'quote' | 'code' | 'table' | 'divider' | 'image-library' | 'image-upload'
export interface SlashItem { id: SlashId; title: string; hint: string; keywords: string[]; icon: IconName }

export const SLASH_ITEMS: SlashItem[] = [
  { id: 'text', title: 'Text', hint: 'Plain paragraph', keywords: ['paragraph', 'p', 'plain'], icon: 'textT' },
  { id: 'h1', title: 'Heading 1', hint: 'Large section heading', keywords: ['h1', 'title', 'heading', '#'], icon: 'headingH1' },
  { id: 'h2', title: 'Heading 2', hint: 'Medium section heading', keywords: ['h2', 'heading', 'subtitle', '##'], icon: 'headingH2' },
  { id: 'h3', title: 'Heading 3', hint: 'Small section heading', keywords: ['h3', 'heading', '###'], icon: 'headingH3' },
  { id: 'ul', title: 'Bulleted list', hint: 'A simple list', keywords: ['bullet', 'unordered', 'ul', 'list', '-'], icon: 'tasks' },
  { id: 'ol', title: 'Numbered list', hint: 'A list with numbers', keywords: ['number', 'ordered', 'ol', 'list', '1.'], icon: 'tasks' },
  { id: 'todo', title: 'To-do list', hint: 'Checkboxes to tick off', keywords: ['todo', 'task', 'checkbox', 'check', 'checklist', '[]'], icon: 'check' },
  { id: 'quote', title: 'Quote', hint: 'Set a passage apart', keywords: ['blockquote', 'cite', '>'], icon: 'chat' },
  { id: 'code', title: 'Code block', hint: 'Monospace code with highlighting', keywords: ['fence', 'snippet', 'pre', '```'], icon: 'code' },
  { id: 'table', title: 'Table', hint: 'Rows and columns', keywords: ['grid', 'spreadsheet', 'rows', 'columns'], icon: 'sheet' },
  { id: 'divider', title: 'Divider', hint: 'A horizontal rule', keywords: ['hr', 'rule', 'line', 'separator', '---'], icon: 'minus' },
  { id: 'image-library', title: 'Image from Library', hint: 'Pick one of your image files', keywords: ['picture', 'photo', 'img', 'library', 'file'], icon: 'image' },
  { id: 'image-upload', title: 'Upload image', hint: 'Add an image from this computer', keywords: ['picture', 'photo', 'img', 'upload', 'file'], icon: 'download' },
]

/** Items matching what was typed after "/": title prefix first, then word starts, keywords, then any substring. An empty query lists everything in menu order. */
export function filterSlash(query: string, items: SlashItem[] = SLASH_ITEMS): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return items
  const rank = (i: SlashItem): number => {
    const t = i.title.toLowerCase()
    if (t.startsWith(q)) return 0
    if (t.split(/\s+/).some((w) => w.startsWith(q))) return 1
    if (i.keywords.some((k) => k.startsWith(q))) return 2
    if (t.includes(q) || i.keywords.some((k) => k.includes(q))) return 3
    return -1
  }
  return items.map((i, n) => ({ i, n, r: rank(i) })).filter((x) => x.r >= 0).sort((a, b) => a.r - b.r || a.n - b.n).map((x) => x.i)
}
