import { Children, createContext, isValidElement, memo, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../api'
import ReactMarkdown, { defaultUrlTransform, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { containsMath, mermaidClosed } from '../lib/md'
import { normalizeMathBlocks } from '../lib/mathBlocks'
import { repairStreamingMarkdown } from '../lib/streamRepair'
import { splitMarkdown, blockStartLine, hasRawHtml } from '../lib/splitMarkdown'
import { isHtmlPreview, prepEmbeds } from '../lib/embeds'
import { emit } from '../lib/bus'
import { codeWrapDefault } from '../lib/codeWrap'
import { parseConnectLink } from '../lib/connect'
import { parseMeetingLink } from '../plugins/meetings/lib/text'
import { tokenizeMentions } from '../lib/mentions'
import { Icon } from './icons'
import { LinkIcon, noteVisit } from './LinkIcon'
import { MermaidBlock } from './MermaidBlock'
import { EmbedCtx, HtmlPreview, MdImg, type Embeds } from './MdEmbed'
import { Button, ContextMenu, MenuTrigger, Tip, type MenuEntry, type MenuItem } from '../ui'
import { ALERTS, fragmentToMarkdown, gridCsv, gridHtml, gridMarkdown, gridPng, gridText, headingSlug, insightToAlert, parseAlert, parseCitation, parseThreadLink, splitTemplates, templatePrompt, TEMPLATE_KINDS, type ArtifactTemplate, type Grid } from '../lib/mdActions'
import { parseFileLink, relativeTo } from '../../../shared/fileLink'
import { FileLinkCtx, MEDIA, OutsideFile } from './fileLinkEnv'
import { dragFileOut } from '../lib/chipDrag'
import { openIn } from '../lib/editorPref'
import { PR_LINK, PrLink } from '../plugins/pulls/PrLink'
import { WHITE } from '../lib/artColors'
import { t as tl } from '../../../shared/i18n'

// KaTeX and its plugins load the first time a reply has math in it.
type Plug = NonNullable<Options['remarkPlugins']>[number]
let mathLoad: Promise<{ remark: Plug; rehype: Plug }> | undefined
// trust:false (no \href, \url...); unknown commands render as source instead of throwing
const loadMath = () => (mathLoad ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')])
  .then(([m, k]) => ({ remark: m.default, rehype: [k.default, { trust: false, strict: 'ignore', throwOnError: false }] as Plug })))

// Syntax highlighting loads the first time a fence with a language is shown; until then (or if the chunk fails) code stays plain.
let hlLoad: Promise<typeof import('../lib/highlight')> | undefined
let hlMod: typeof import('../lib/highlight') | undefined
export const loadHighlight = () => (hlLoad ??= import('../lib/highlight').then((m) => (hlMod = m)))
// above this a fence stays plain: tokenising a huge paste would block the main thread
const HL_MAX = 20000

/** Rehype: top-level blocks carry their source start line, for the editor's synced scrolling. `startLine` is the block's first line in the whole reply. */
type HNode = { type: string; properties?: Record<string, unknown>; position?: { start: { line: number } }; children?: HNode[] }
const lineAnchors = (startLine = 1) => (tree: HNode) => { for (const n of tree.children ?? []) if (n.type === 'element' && n.position) n.properties = { ...n.properties, 'data-line': n.position.start.line + startLine - 1 } }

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
  protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), 'meeting', 'boathouse', 't3-citation'] },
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

/** Each block picks its own text direction, so an Arabic or Hebrew paragraph reads right-to-left inside an English reply. */
const AUTO_DIR = new Set(['p', 'li', 'blockquote', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const autoDir = () => (tree: HNode) => {
  const walk = (n: HNode & { tagName?: string }) => { if (n.type === 'element' && n.tagName && AUTO_DIR.has(n.tagName)) n.properties = { ...n.properties, dir: 'auto' }; n.children?.forEach((c) => walk(c)) }
  walk(tree)
}

/** Order matters: raw, then sanitize, then our own, then katex (its output must not be sanitized). Code is highlighted in CodeBlock, not here. Without a tag-like `<` in the source, raw + sanitize are skipped. */
export const mdRehype = (html: boolean, math?: Plug, startLine = 1): NonNullable<Options['rehypePlugins']> =>
  [keepMeta, ...(html ? [rehypeRaw, [rehypeSanitize, sanitizeSchema] as Plug, taskInputsOnly] : []), [lineAnchors, startLine] as Plug, autoDir, ...(math ? [math] : [])]

export const textOf = (n: ReactNode): string =>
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
    <Button type="button" disabled={state === 'busy' || state === 'saved'} tip={failed ? state : undefined} onClick={() => void save()} variant="ghost" size="sm">
      <Icon name={state === 'saved' ? 'check' : 'file'} size={13} /> {state === 'saved' ? tl('Saved') : failed ? tl('Could not save') : label}
    </Button>
  )
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
export const tableCsv = (t: HTMLTableElement): string => [...t.rows].map((r) => [...r.cells].map((c) => csvCell(c.textContent ?? '')).join(',')).join('\n')

/** `code` is the plain text (Copy, Save, and what shows until highlighting is ready). */
/** A coding tab provides this: "Run in terminal" on a shell block pastes the command into the tab's terminal. Absent = no button. */
export const RunCtx = createContext<((command: string) => void) | null>(null)
const SHELL_LANGS = new Set(['sh', 'bash', 'zsh', 'shell', 'shellscript', 'console', 'fish'])

export function CodeBlock({ lang, code, saveTo, plain }: { lang: string; code: string; saveTo?: string; /** No rendered preview of a markdown fence (it would load images and icons). */ plain?: boolean }) {
  const [copied, setCopied] = useState(false)
  const [, bump] = useState(0)
  const [wrap, setWrap] = useState(codeWrapDefault)
  const [preview, setPreview] = useState(true)
  const runIn = useContext(RunCtx)
  const isMd = !plain && (lang === 'markdown' || lang === 'md')
  // streaming blocks stay plain, and are not remounted when they finish (see MdBlock), so this flips in place
  const want = !useContext(MdCtx).streaming && !!lang && code.length <= HL_MAX
  useEffect(() => { if (want && !hlMod) void loadHighlight().then(() => bump((n) => n + 1)).catch(() => {}) }, [want])
  const hl = useMemo(() => (want && hlMod ? hlMod.highlightCode(lang, code) : null), [want, lang, code, hlMod])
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
        {isMd && <Button type="button" aria-pressed={preview} onClick={() => setPreview((v) => !v)} variant="ghost" size="sm">{preview ? tl('Source') : tl('Preview')}</Button>}
        {!(isMd && preview) && <Tip whenCut label={tl('Wrap')}><Button type="button" aria-pressed={wrap} onClick={() => setWrap((v) => !v)} variant="ghost" size="sm" aria-label={tl('Wrap')}><Icon name="wrap" size={13} /> <span className="cb-word">{tl('Wrap')}</span></Button></Tip>}
        {runIn && SHELL_LANGS.has(lang) && <Button type="button" onClick={() => runIn(code)} variant="ghost" size="sm" aria-label={tl('Run in terminal')}><Icon name="terminal" size={13} /> {tl('Run')}</Button>}
        {saveTo && <SaveButton agentId={saveTo} get={() => code} format="code" lang={lang} label={tl('Save')} />}
        <Tip whenCut label={copied ? tl('Copied') : tl('Copy')}>
          <Button type="button" onClick={copy} aria-label={copied ? tl('Copied') : tl('Copy code')} variant="ghost" size="sm">
            <Icon name={copied ? 'check' : 'copy'} size={13} /> <span className="cb-word">{copied ? tl('Copied') : tl('Copy')}</span>
          </Button>
        </Tip>
      </div>
      {isMd && preview ? <div className="codeblock-preview"><Markdown text={code} /></div>
        : <pre tabIndex={0} className={wrap ? 'wrap' : undefined}><code className={lang ? `language-${lang}` : undefined}>{hl ?? code}</code></pre>}
    </div>
  )
}

/** Double-click on inline code takes the whole piece (`pnpm test:scoped`), not the word the browser picks. Code blocks, and code that is a link, keep their own. */
export const selectInlineCode = (e: { target: EventTarget }): void => {
  const code = (e.target as Element).closest?.('code')
  if (code && !code.closest('pre, a, button')) window.getSelection()?.selectAllChildren(code)
}

/** Scroll to the heading a `#slug` link names, inside the same reply. */
export const jumpTo = (from: Element, slug: string) => {
  let id = slug
  try { id = decodeURIComponent(slug) } catch { /* keep as written */ }
  const el = [...(from.closest('.md')?.querySelectorAll('[id]') ?? [])].find((e) => e.id === `user-content-${id}` || e.id === id)
  el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

/** h1-h6: an id GitHub-style `#slug` links can reach, and a link icon that copies the section's anchor on hover. */
export const headingComponent = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', names?: string[]) => ({ node: _n, children, ...rest }: { node?: unknown; children?: ReactNode }) => {
  const slug = headingSlug(textOf(children))
  return (
    <Tag {...rest} id={slug ? `user-content-${slug}` : undefined}>
      {names ? chipify(children, names) : children}
      {slug && <a className="md-anchor" href={`#${slug}`} aria-label={tl('Link to this section')} onClick={(e) => { e.preventDefault(); jumpTo(e.currentTarget, slug) }}>#</a>}
    </Tag>
  )
}

/** Module-level so react-markdown sees one component type across renders (an inline one remounts every link, and its icon). */
const MdLink = ({ href, children }: { href?: string; children?: ReactNode }) => {
  if (href && PR_LINK.test(href)) return <PrLink href={href}>{children}</PrLink> // a GitHub pull request: hover card, opens in-app
  const thread = parseThreadLink(href)
  if (thread) return <Button variant="ghost" className="md-chip" title={tl('Open this thread')} onClick={() => emit('navigate', `code:${thread.agentId}/${thread.sessionId}`)}><Icon name="branch" size={12} />{children}</Button>
  const cite = parseCitation(href)
  if (cite) return <span className="md-cite" title={cite.comment ?? tl('Quoted reply')}><Icon name="reply" size={12} /><span className="md-cite-text">{cite.text}</span>{cite.comment && <span className="md-cite-note">{cite.comment}</span>}</span>
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [outside, setOutside] = useState(false)
  const env = useContext(FileLinkCtx)
  const fl = typeof window !== 'undefined' && typeof window.desktop?.openInEditor === 'function' ? parseFileLink(href, env?.cwd) : null
  const pos = fl?.line ? { line: fl.line, column: fl.column } : undefined
  const rel = fl ? relativeTo(fl.path, env?.cwd) : null
  const copy = (t: string) => void navigator.clipboard.writeText(t).catch(() => {})
  /** A click: the session's Files view for a path in its folder; a read-only panel for one outside it; the editor where there is no session. */
  const openFile = () => { if (!fl) return; if (env && rel) env.openFile(rel, fl.line); else if (env) setOutside(true); else void openIn(fl.path, pos) }
  const openLink = (beside: boolean) => {
    if (!href) return
    noteVisit(href)
    const d = { href, beside, handled: false }
    emit('open-link', d)
    if (!d.handled) void window.desktop.openExternal(href).catch(() => {})
  }
  const items: MenuItem[] = fl ? [
    ...(env ? [{ label: rel ? 'Open file' : 'Open read-only', icon: 'file' as const, onSelect: openFile }] : []),
    { label: tl('Open in editor'), icon: 'code', onSelect: () => void openIn(fl.path, pos) },
    ...(env && rel && env.openDiff ? [{ label: tl('Open diff'), icon: 'file' as const, onSelect: () => env.openDiff!(rel) }] : []),
    ...(env && rel ? [{ label: MEDIA.test(fl.path) ? 'Preview' : 'Open in tab', icon: 'file' as const, onSelect: () => env.openTab(rel) }] : []),
    { label: tl('Reveal in Finder'), icon: 'folder', onSelect: () => void window.desktop.revealPath?.(fl.path).catch(() => {}) },
    ...(typeof window.desktop.downloadFile === 'function' ? [{ label: tl('Download'), icon: 'download' as const, onSelect: () => void window.desktop.downloadFile(fl.path).catch(() => {}) }] : []),
    ...(rel ? [{ label: tl('Copy relative path'), icon: 'copy' as const, onSelect: () => copy(rel) }] : []),
    { label: tl('Copy path'), icon: 'copy', onSelect: () => copy(fl.path) },
  ] : href && !href.startsWith('#') ? [
    { label: tl('Open'), onSelect: () => openLink(false) },
    { label: tl('Open beside'), onSelect: () => openLink(true) },
    { label: tl('Open in system browser'), onSelect: () => void window.desktop.openExternal(href).catch(() => {}) },
    { label: tl('Copy link'), icon: 'copy', onSelect: () => copy(href) },
  ] : []
  return (<>
  <a
    href={href}
    draggable={fl || (href && !href.startsWith('#')) ? true : undefined}
    onDragStart={fl ? (e) => dragFileOut(e, fl.path, env?.local !== false) : href && !href.startsWith('#') ? (e) => { e.dataTransfer.setData('text/uri-list', href); e.dataTransfer.setData('text/plain', href); e.dataTransfer.effectAllowed = 'copyLink' } : undefined}
    onAuxClick={(e) => { if (e.button === 1 && href && !fl) { e.preventDefault(); noteVisit(href); const d = { href, beside: false, handled: false, alt: true }; emit('open-link', d); if (!d.handled) void window.desktop.openExternal(href).catch(() => {}) } }} // middle-click: the other target
    onContextMenu={items.length ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }) } : undefined}
    onClick={(e) => {
      e.preventDefault()
      if (href?.startsWith('#')) return void jumpTo(e.currentTarget, href.slice(1))
      if (fl) return openFile()
      const ml = parseMeetingLink(href)
      if (ml) return emit('meeting:open', ml)
      const cl = href && parseConnectLink(href)
      if (cl) return emit('navigate', `connect:${cl}`)
      if (!href) return
      noteVisit(href)
      // A link in chat opens as a tab on the Stage (⌘-click: beside; Alt-click or middle-click: the system browser, or the tab when Settings > Browser says links open in the system browser); where no Stage listens (settings, a standalone viewer) it goes to the system browser.
      const d = { href, beside: e.metaKey || e.ctrlKey, handled: false, alt: e.altKey }
      emit('open-link', d)
      if (!d.handled) void window.desktop.openExternal(href).catch(() => {})
    }}
  >
    <LinkIcon href={href} />
    {children}
  </a>
  {menu && items.length > 0 && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={items} />}
  {outside && fl && <OutsideFile path={fl.path} line={fl.line} onClose={() => setOutside(false)} />}
  </>)
}

/** What a block's `pre` and `table` need. By context so those components are module-level: a closure per render would remount code blocks, mermaid and html previews when a block stops streaming. */
type MdCtxV = { streaming: boolean; saveTo?: string; src: string; embedsOn: boolean }
const MdCtx = createContext<MdCtxV>({ streaming: false, src: '', embedsOn: false })

type HastEl = { position?: { end: { offset?: number } }; children?: { properties?: { dataMeta?: string } }[] }
function Pre({ node, children }: { node?: HastEl; children?: ReactNode }) {
  const { streaming, saveTo, src, embedsOn } = useContext(MdCtx)
  const code = Children.toArray(children)[0]
  const cp = isValidElement(code) ? (code.props as { className?: string }) : {}
  const lang = /language-([\w+-]+)/.exec(cp.className ?? '')?.[1] ?? ''
  const body = textOf(children).replace(/\n$/, '')
  if (embedsOn && isHtmlPreview(lang, node?.children?.[0]?.properties?.dataMeta)) return <HtmlPreview code={body} />
  const block = <CodeBlock lang={lang} code={body} saveTo={streaming ? undefined : saveTo} />
  if (lang !== 'mermaid') return block
  // offsets are relative to this block's source
  return <MermaidBlock code={body} pending={streaming && !mermaidClosed(src, node?.position?.end.offset ?? src.length)} source={block} />
}
/** GitHub alerts: `> [!NOTE]` and friends become a callout; any other quote stays a quote. */
export function Blockquote({ children }: { children?: ReactNode }) {
  const kids = Children.toArray(children)
  const pi = kids.findIndex((k) => isValidElement(k) && k.type === 'p')
  const p = kids[pi]
  const found = isValidElement(p) ? parseAlert(textOf((p.props as { children?: ReactNode }).children)) : null
  if (!found || !isValidElement(p)) return <blockquote>{children}</blockquote>
  // the marker is the first text node of the paragraph
  let done = false
  const inner = Children.toArray((p.props as { children?: ReactNode }).children).map((c) => {
    if (done || typeof c !== 'string') return c
    done = true
    return parseAlert(c)?.rest ?? c
  })
  const body = kids.map((k, i) => (i === pi ? <p key={i}>{inner}</p> : k))
  return <div className={`md-alert md-alert-${found.kind}`} role="note"><div className="md-alert-title">{ALERTS[found.kind]}</div>{body}</div>
}
function Table({ children }: { children?: ReactNode }) {
  const { streaming, saveTo } = useContext(MdCtx)
  return <MdTable saveTo={streaming ? undefined : saveTo}>{children}</MdTable>
}

// the default drops `meeting:` and `boathouse:` links
const urlTransform = (u: string) => (parseMeetingLink(u) || parseConnectLink(u) || parseThreadLink(u) || parseCitation(u) ? u : defaultUrlTransform(u))

/** One top-level block, memoised on its props: a finished block skips re-parse while a later one streams. */
const MdBlock = memo(function MdBlock({ source, startLine, streaming, saveTo, embedsOn, html, remark, math, components }: {
  source: string; startLine: number; streaming: boolean; saveTo?: string; embedsOn: boolean; html: boolean; remark: Plug[]; math?: Plug; components: NonNullable<Options['components']>
}) {
  const rehype = useMemo(() => mdRehype(html, math, startLine), [html, math, startLine])
  const ctx = useMemo(() => ({ streaming, saveTo, src: source, embedsOn }), [streaming, saveTo, source, embedsOn])
  return (
    <MdCtx.Provider value={ctx}>
      <ReactMarkdown remarkPlugins={remark} rehypePlugins={rehype} urlTransform={urlTransform} components={components}>{source}</ReactMarkdown>
    </MdCtx.Provider>
  )
})

/** Links open in the system browser through the preload bridge. */
/** `mentions`: Bot/crew names whose `@Name` shows as a chip (plain text only). */
/** `embeds`: markdown docs only; html canvases (`![[x.html]]`, `![](x.html)`, ```html preview) render as live frames. */
/** `caret`: the blinking caret at the end of a streaming reply (Dev mode only; streaming behavior itself is always on). */
type MarkdownProps = { text: string; streaming?: boolean; caret?: boolean; saveTo?: string; mentions?: string[]; embeds?: Embeds }
/** Memoised on content: a streamed token re-renders Chat, but only the entry whose text changed re-parses. */
export const Markdown = memo(MarkdownImpl, (a, b) => a.text === b.text && a.streaming === b.streaming && a.caret === b.caret && a.saveTo === b.saveTo && a.mentions?.join('\n') === b.mentions?.join('\n') && a.embeds?.agentId === b.embeds?.agentId && a.embeds?.ownerKind === b.embeds?.ownerKind && a.embeds?.html === b.embeds?.html && a.embeds?.dir === b.embeds?.dir && a.embeds?.images === b.embeds?.images)
function MarkdownImpl({ text, streaming = false, caret = true, saveTo, mentions, embeds: emb }: MarkdownProps) {
  const embeds = useMemo(() => emb, [emb?.agentId, emb?.ownerKind, emb?.html, emb?.dir, emb?.images]) // eslint-disable-line react-hooks/exhaustive-deps -- new object each render
  const wantsMath = containsMath(text)
  const [math, setMath] = useState<{ remark: Plug; rehype: Plug } | null>(null)
  useEffect(() => { if (wantsMath && !math) void loadMath().then(setMath).catch(() => {}) }, [wantsMath, math])
  const withMath = wantsMath && !!math
  const src = useMemo(() => {
    const t = streaming ? repairStreamingMarkdown(text) : text
    return prepEmbeds(withMath ? normalizeMathBlocks(insightToAlert(t)) : insightToAlert(t), !!embeds)
  }, [text, streaming, withMath, !!embeds]) // eslint-disable-line react-hooks/exhaustive-deps -- `embeds` only matters as a flag
  // a tag-like `<` turns raw html on, and html like <details> can span blank lines, so such a source renders whole
  const html = hasRawHtml(src)
  // Codex `::artifact-template{}` lines become cards; the markdown between them renders as usual
  const parts = useMemo<(string | ArtifactTemplate)[]>(() => splitTemplates(src).flatMap((p): (string | ArtifactTemplate)[] => (typeof p !== 'string' ? [p] : html ? [p] : splitMarkdown(p))), [html, src])
  const srcs = parts.map((p) => (typeof p === 'string' ? p : ''))
  const useTemplate = (t: ArtifactTemplate) => { if (saveTo) emit('composer-append', { agentId: saveTo, text: templatePrompt(t) }) }
  const onCopy = (e: React.ClipboardEvent) => {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return
    const frag = sel.getRangeAt(0).cloneContents()
    if (!frag.querySelector('*')) return // inside one text run: the browser's own copy is already right
    const box = document.createElement('div'); box.appendChild(frag.cloneNode(true))
    e.clipboardData.setData('text/plain', fragmentToMarkdown(frag)); e.clipboardData.setData('text/html', box.innerHTML)
    e.preventDefault()
  }
  const names = mentions?.join('\n')
  const hasAt = text.includes('@')
  const components = useMemo<NonNullable<Options['components']>>(() => ({
    ...(mentions && hasAt ? mentionComponents(mentions) : {}),
    a: MdLink,
    img: MdImg,
    pre: Pre as never,
    table: Table as never,
    blockquote: Blockquote as never,
    ...Object.fromEntries((['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).map((t) => [t, headingComponent(t, mentions && hasAt ? mentions : undefined)])),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `names` stands in for `mentions` (new array each render)
  }), [names, hasAt])
  const remark = useMemo<Plug[]>(() => (withMath ? [remarkGfm, math.remark] : [remarkGfm]), [withMath, math])
  return (
    <div className={`md${streaming ? ' streaming' : ''}${streaming && caret ? ' caret' : ''}`} onCopy={onCopy} onDoubleClick={selectInlineCode}>
      <EmbedCtx.Provider value={embeds ?? null}>
        {parts.map((b, i) => typeof b !== 'string' ? <TemplateCard key={i} t={b} onUse={saveTo ? () => useTemplate(b) : undefined} /> : (
          <MdBlock key={i} source={b} startLine={blockStartLine(srcs, i)} streaming={streaming && i === parts.length - 1} saveTo={saveTo} embedsOn={!!embeds}
            html={html} remark={remark} math={withMath ? math.rehype : undefined} components={components} />
        ))}
      </EmbedCtx.Provider>
    </div>
  )
}

/** A Codex artifact template the reply offers: Use template drops its prompt into the composer. */
export function TemplateCard({ t, onUse }: { t: ArtifactTemplate; onUse?: () => void }) {
  return (
    <div className="md-template" role="group" aria-label={`${t.name} template`} dir="auto">
      <span className="md-template-ico"><Icon name="file" size={16} /></span>
      <span className="md-template-text"><strong>{t.name}</strong><span className="hint">{tl('{v0} template', { v0: TEMPLATE_KINDS[t.kind] })}</span></span>
      {onUse && <Button type="button" size="sm" variant="secondary" onClick={onUse}>{tl('Use template')}</Button>}
    </div>
  )
}

export function MdTable({ children, saveTo }: { children: ReactNode; saveTo?: string }) {
  const ref = useRef<HTMLTableElement>(null)
  const grid = (): Grid => [...(ref.current?.rows ?? [])].map((r) => [...r.cells].map((c) => c.textContent ?? ''))
  const copyAs = (f: (g: Grid) => string) => () => { void navigator.clipboard.writeText(f(grid())).catch(() => {}) }
  const items: MenuEntry[] = [
    { label: tl('Copy as Markdown'), onSelect: copyAs(gridMarkdown) },
    { label: tl('Copy as CSV'), onSelect: copyAs(gridCsv) },
    { label: tl('Copy as HTML'), onSelect: copyAs(gridHtml) },
    { label: tl('Copy as text'), onSelect: copyAs(gridText) },
    { label: tl('Copy as image'), onSelect: () => {
      const t = ref.current
      if (!t) return
      const cs = getComputedStyle(t), bg = getComputedStyle(t.closest('.md') ?? t).backgroundColor
      void gridPng(grid(), { bg: bg === 'rgba(0, 0, 0, 0)' ? WHITE : bg, fg: cs.color, line: 'rgba(128,128,128,0.4)', head: 'rgba(128,128,128,0.15)', font: cs.fontFamily })
        .then((b) => b && navigator.clipboard.write([new ClipboardItem({ 'image/png': b })])).catch(() => {})
    } },
  ]
  return (
    <div className="md-table">
      <table ref={ref}>{children}</table>
      <div className="md-table-actions">
        <MenuTrigger label={tl('Copy table')} items={items}>
          {(p) => <Button {...p} type="button" variant="ghost" size="sm" aria-label={tl('Copy table')}><Icon name="copy" size={13} /> <span className="cb-word">{tl('Copy table')}</span></Button>}
        </MenuTrigger>
        {saveTo && <SaveButton agentId={saveTo} get={() => (ref.current ? tableCsv(ref.current) : '')} format="csv" label={tl('Save table')} />}
      </div>
    </div>
  )
}
