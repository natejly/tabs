import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import ReactMarkdown, { defaultUrlTransform, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { containsMath, mermaidClosed, prepMath } from '../lib/md'
import { isHtmlPreview, prepEmbeds } from '../lib/embeds'
import { emit } from '../lib/bus'
import { parseConnectLink } from '../lib/connect'
import { parseMeetingLink } from '../plugins/meetings/lib/text'
import { tokenizeMentions } from '../lib/mentions'
import { Icon } from './icons'
import { LinkIcon } from './LinkIcon'
import { MermaidBlock } from './MermaidBlock'
import { EmbedCtx, HtmlPreview, MdImg, type Embeds } from './MdEmbed'

// KaTeX and its plugins load the first time a reply has math in it.
type Plug = NonNullable<Options['remarkPlugins']>[number]
let mathLoad: Promise<{ remark: Plug; rehype: Plug }> | undefined
// trust:false (no \href, \url...); unknown commands render as source instead of throwing
const loadMath = () => (mathLoad ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')])
  .then(([m, k]) => ({ remark: m.default, rehype: [k.default, { trust: false, strict: 'ignore', throwOnError: false }] as Plug })))

/** Rehype: top-level blocks carry their source start line, for the editor's synced scrolling. */
type HNode = { type: string; properties?: Record<string, unknown>; position?: { start: { line: number } }; children?: HNode[] }
const lineAnchors = () => (tree: HNode) => { for (const n of tree.children ?? []) if (n.type === 'element' && n.position) n.properties = { ...n.properties, 'data-line': n.position.start.line } }

/** Rehype before raw: hast-util-raw drops node.data, so a fence's meta (```html preview) rides along as a property. */
const keepMeta = () => (tree: { children?: unknown[] }) => {
  const walk = (n: { type?: string; tagName?: string; data?: { meta?: string }; properties?: Record<string, unknown>; children?: unknown[] }) => {
    if (n.type === 'element' && n.tagName === 'code' && n.data?.meta) n.properties = { ...n.properties, dataMeta: n.data.meta }
    n.children?.forEach((c) => walk(c as typeof n))
  }
  walk(tree)
}

/** Safe raw HTML: the default schema (no script/iframe/style/form, no on*, http/https/mailto/... hrefs) plus a few tags; `style` is never allowed. */
const sanitizeSchema = {
  ...defaultSchema,
  // ids are kept as-is (footnote ids arrive prefixed already; the default would double the prefix) but only `user-content-` ones, so page html cannot clobber DOM globals
  clobber: ['name'],
  // meeting: and boathouse: links are ours; the default drops them
  protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), 'meeting', 'boathouse'] },
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark', 'kbd', 'sub', 'sup', 'details', 'summary', 'br'],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []).filter((a) => a !== 'id'), ['id', /^(user-content-|footnote-label$)/]],
    details: ['open'],
    img: [...(defaultSchema.attributes?.img ?? []), 'width', 'height'],
    code: [...(defaultSchema.attributes?.code ?? []), 'dataMeta'],
    // remark-math's classes; katex runs after sanitize
    span: [...(defaultSchema.attributes?.span ?? []), ['className', 'math', 'math-inline']],
    div: [...(defaultSchema.attributes?.div ?? []), ['className', 'math', 'math-display']],
  },
}

/** Rehype after sanitize: the only inputs are GFM task checkboxes, so drop any other one (the default schema allows a disabled checkbox from `<form><input>`). */
const taskInputsOnly = () => (tree: HNode) => {
  const walk = (n: HNode & { tagName?: string }, task: boolean) => {
    task ||= n.tagName === 'li' && String(n.properties?.className ?? '').includes('task-list-item')
    n.children = n.children?.filter((c) => (c as { tagName?: string }).tagName !== 'input' || task)
    for (const c of n.children ?? []) walk(c, task)
  }
  walk(tree, false)
}

/** Order matters: raw, then sanitize, then our own, then katex (its output must not be sanitized). Without a tag-like `<` in the source, raw + sanitize are skipped. */
export const mdRehype = (html: boolean, math?: Plug): NonNullable<Options['rehypePlugins']> =>
  [keepMeta, ...(html ? [rehypeRaw, [rehypeSanitize, sanitizeSchema] as Plug, taskInputsOnly] : []), lineAnchors, ...(math ? [math] : [])]

const textOf = (n: ReactNode): string =>
  typeof n === 'string' || typeof n === 'number' ? String(n)
  : Array.isArray(n) ? n.map(textOf).join('')
  : isValidElement(n) ? textOf((n.props as { children?: ReactNode }).children)
  : ''

/** Text children with `@Name` mentions turned into chips; code and links are never passed through here. */
function chipify(children: ReactNode, names: string[]): ReactNode {
  return Children.map(children, (c) => typeof c === 'string' && c.includes('@')
    ? tokenizeMentions(c, names).map((s, i) => ('mention' in s ? <span key={i} className="mention">@{s.mention}</span> : s.text))
    : c)
}
const MENTION_TAGS = ['p', 'li', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'strong'] as const
const mentionComponents = (names: string[]): NonNullable<Options['components']> =>
  Object.fromEntries(MENTION_TAGS.map((Tag) => [Tag, ({ node: _n, children, ...rest }: { node?: unknown; children?: ReactNode }) => <Tag {...rest}>{chipify(children, names)}</Tag>]))

/** "Save to Files": makes a Bot file from a reply, a code block or a table. */
export function SaveButton({ agentId, get, format, lang, label = 'Save to Files' }: { agentId: string; get(): string; format: 'md' | 'code' | 'csv'; lang?: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'saved' | string>('idle')
  const save = async () => {
    setState('busy')
    try { await api.saveToLibrary({ agentId, text: get(), format, lang }); setState('saved') } catch (e) { setState(errText(e)) }
  }
  const failed = !['idle', 'busy', 'saved'].includes(state)
  return (
    <button type="button" className="btn ghost sm" disabled={state === 'busy' || state === 'saved'} title={failed ? state : undefined} onClick={() => void save()}>
      <Icon name={state === 'saved' ? 'check' : 'file'} size={13} /> {state === 'saved' ? 'Saved' : failed ? 'Could not save' : label}
    </button>
  )
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
export const tableCsv = (t: HTMLTableElement): string => [...t.rows].map((r) => [...r.cells].map((c) => csvCell(c.textContent ?? '')).join(',')).join('\n')

function CodeBlock({ lang, code, saveTo }: { lang: string; code: string; saveTo?: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard unavailable */ }
  }
  return (
    <div className="codeblock">
      <div className="codeblock-head">
        <span className="codeblock-lang">{lang || 'text'}</span>
        {saveTo && <SaveButton agentId={saveTo} get={() => code} format="code" lang={lang} label="Save" />}
        <button type="button" className="btn ghost sm" onClick={copy} aria-label={copied ? 'Copied' : 'Copy code'}>
          <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre tabIndex={0}><code>{code}</code></pre>
    </div>
  )
}

/** Module-level so react-markdown sees one component type across renders (an inline one remounts every link, and its icon). */
const MdLink = ({ href, children }: { href?: string; children?: ReactNode }) => (
  <a
    href={href}
    onClick={(e) => {
      e.preventDefault()
      const ml = parseMeetingLink(href)
      if (ml) return emit('meeting:open', ml)
      const cl = href && parseConnectLink(href)
      if (cl) return emit('navigate', `connect:${cl}`)
      if (href) void window.desktop.openExternal(href).catch(() => {})
    }}
  >
    <LinkIcon href={href} />
    {children}
  </a>
)

/** Links open in the system browser through the preload bridge. */
/** `mentions`: Bot/crew names whose `@Name` shows as a chip (plain text only). */
/** `embeds`: markdown docs only; html canvases (`![[x.html]]`, `![](x.html)`, ```html preview) render as live frames. */
type MarkdownProps = { text: string; streaming?: boolean; saveTo?: string; mentions?: string[]; embeds?: Embeds }
/** Memoised on content: a streamed token re-renders Chat, but only the entry whose text changed re-parses. */
export const Markdown = memo(MarkdownImpl, (a, b) => a.text === b.text && a.streaming === b.streaming && a.saveTo === b.saveTo && a.mentions?.join('\n') === b.mentions?.join('\n') && a.embeds?.agentId === b.embeds?.agentId && a.embeds?.ownerKind === b.embeds?.ownerKind && a.embeds?.html === b.embeds?.html)
function MarkdownImpl({ text, streaming, saveTo, mentions, embeds: emb }: MarkdownProps) {
  const embeds = useMemo(() => emb, [emb?.agentId, emb?.ownerKind, emb?.html]) // eslint-disable-line react-hooks/exhaustive-deps -- new object each render
  const wantsMath = containsMath(text)
  const [math, setMath] = useState<{ remark: Plug; rehype: Plug } | null>(null)
  useEffect(() => { if (wantsMath && !math) void loadMath().then(setMath).catch(() => {}) }, [wantsMath, math])
  const withMath = wantsMath && !!math
  const src = prepEmbeds(withMath ? prepMath(text) : text, !!embeds)
  const srcRef = useRef(src)
  srcRef.current = src
  const names = mentions?.join('\n')
  const hasAt = text.includes('@')
  const components = useMemo<NonNullable<Options['components']>>(() => ({
    ...(mentions && hasAt ? mentionComponents(mentions) : {}),
    a: MdLink,
    img: MdImg,
    pre: ({ node, children }) => {
      const code = Children.toArray(children)[0]
      const cls = isValidElement(code) ? ((code.props as { className?: string }).className ?? '') : ''
      const lang = /language-([\w+-]+)/.exec(cls)?.[1] ?? ''
      const body = textOf(children).replace(/\n$/, '')
      if (embeds && isHtmlPreview(lang, (node?.children?.[0] as { properties?: { dataMeta?: string } } | undefined)?.properties?.dataMeta)) return <HtmlPreview code={body} />
      const block = <CodeBlock lang={lang} code={body} saveTo={streaming ? undefined : saveTo} />
      if (lang !== 'mermaid') return block
      const end = node?.position?.end.offset ?? srcRef.current.length
      return <MermaidBlock code={body} pending={!!streaming && !mermaidClosed(srcRef.current, end)} source={block} />
    },
    table: ({ children }) => <MdTable saveTo={streaming ? undefined : saveTo}>{children}</MdTable>,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `names` stands in for `mentions` (new array each render)
  }), [names, hasAt, streaming, saveTo, !!embeds])
  return (
    <div className={streaming ? 'md streaming' : 'md'}>
      <EmbedCtx.Provider value={embeds ?? null}>
      <ReactMarkdown
        remarkPlugins={withMath ? [remarkGfm, math.remark] : [remarkGfm]}
        rehypePlugins={mdRehype(/<[a-z!/?]/i.test(src), withMath ? math.rehype : undefined)}
        urlTransform={(u) => (parseMeetingLink(u) || parseConnectLink(u) ? u : defaultUrlTransform(u))} // the default drops `meeting:` and `boathouse:` links
        components={components}
      >
        {src}
      </ReactMarkdown>
      </EmbedCtx.Provider>
    </div>
  )
}

function MdTable({ children, saveTo }: { children: ReactNode; saveTo?: string }) {
  const ref = useRef<HTMLTableElement>(null)
  return (
    <div className="md-table">
      <table ref={ref}>{children}</table>
      {saveTo && <div className="md-table-actions"><SaveButton agentId={saveTo} get={() => (ref.current ? tableCsv(ref.current) : '')} format="csv" label="Save table" /></div>}
    </div>
  )
}
