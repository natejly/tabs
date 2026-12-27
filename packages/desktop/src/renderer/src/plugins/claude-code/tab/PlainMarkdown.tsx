import React from 'react' // classic-JSX runners (bare tsx --test) need it in scope; the app build uses the automatic runtime
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SHA, shaOfUrl } from './diffNav'
import { useContext, useRef } from 'react'
import { linkTarget } from './linkTarget'
import { parseFileLink } from '../../../../../shared/fileLink'
import { FileLinkCtx } from '../../../components/fileLinkEnv'
import { fileLinkItems, useLinkMenu, webLinkItems } from '../../../components/linkMenu'
import { PR_LINK, PrLink } from '../../pulls/PrLink'
import { RowSession } from './ToolThumbs'
import { Blockquote, CodeBlock, MdTable, TemplateCard, headingComponent, textOf } from '../../../components/Markdown'
import { insightToAlert, splitTemplates, templatePrompt } from '../../../lib/mdActions'
import { emit } from '../../../lib/bus'
import { t as tl } from '../../../../../shared/i18n'
import { Button } from '../../../ui'

/**
 * Markdown for worker text. The chat Markdown turns links and images into chips that ask the server for favicons, and a hostile worker can put
 * data in a domain name that way with no click. Here nothing fetches: an image is its alt text, raw HTML is not rendered, and a link does nothing until clicked.
 */
/** A GitHub pull request opens in the app; a web address opens as a browser tab (the whole address is shown); a path in the session opens over the chat (Ctrl or Cmd click: in the side panel); any other link is its text. */
const Anchor = ({ href, children }: { href?: string; children?: React.ReactNode }) => {
  const sid = useContext(RowSession)
  const env = useContext(FileLinkCtx)
  const link = useRef<HTMLButtonElement>(null)
  const to = linkTarget(href, env?.cwd)
  const show = (panel: boolean) => { if (to?.kind === 'file') env!.openFile(to.rel, to.line, { panel, from: link.current }) }
  const open = (beside: boolean) => { if (to?.kind !== 'web') return; const d = { href: to.url, beside, handled: false }; emit('open-link', d); if (!d.handled) void window.desktop.openExternal(to.url).catch(() => {}) }
  const path = to?.kind === 'file' ? [env!.cwd.replace(/\/+$/, ''), to.rel].filter(Boolean).join('/') : ''
  const { onContextMenu, menu } = useLinkMenu(
    to?.kind === 'file' ? (copyable) => fileLinkItems({ path, rel: to.rel, line: to.line }, env, { copyable, open: () => show(false), inPanel: () => show(true) })
      : to ? () => webLinkItems(to.url, open) : null,
    path ? { path, local: env?.local !== false } : undefined)
  if (href && PR_LINK.test(href)) return <PrLink href={href} sessionId={sid}>{children}</PrLink>
  if (!to) return <span className="ct-link">{children}</span>
  if (to.kind === 'file') return <><Button ref={link} variant="ghost" className="ct-link ct-open" title={`${to.rel || env!.cwd}${to.line ? `:${to.line}` : ''}`} onContextMenu={onContextMenu} onClick={(e) => show(e.metaKey || e.ctrlKey)}>{children}</Button>{menu}</>
  const shown = textOf(children).trim()
  return <><Button variant="ghost" className="ct-link ct-open" title={to.url} onContextMenu={onContextMenu} onClick={(e) => open(e.metaKey || e.ctrlKey)}>{children}</Button>{shown !== href && shown !== to.url && <span className="ct-url"> ({to.url})</span>}{menu}</>
}
/** Code, tables, callouts and headings: the same blocks as the chat, none of which fetch anything (a markdown fence stays source here). */
const PlainPre = ({ children }: { children?: React.ReactNode }) => {
  const code = React.Children.toArray(children)[0]
  const lang = /language-([\w+-]+)/.exec(React.isValidElement(code) ? ((code.props as { className?: string }).className ?? '') : '')?.[1] ?? ''
  return <CodeBlock lang={lang} code={textOf(children).replace(/\n$/, '')} plain />
}
const blocks = { pre: PlainPre, table: ({ children }: { children?: React.ReactNode }) => <MdTable>{children}</MdTable>, blockquote: Blockquote, ...Object.fromEntries((['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const).map((t) => [t, headingComponent(t)])) }
const plain = { ...blocks, a: Anchor, img: ({ alt }: { alt?: string }) => <span className="ct-link">{alt ? `[image: ${alt}]` : '[image]'}</span> }
/** memo: a settled block keeps its text, so the 80 ms stream frames re-parse only the block that is growing. */
export const PlainMarkdown = React.memo(function PlainMarkdown({ text, onCommit }: { text: string; /** A commit sha in the text (inline code, or a forge /commit/ link) becomes a button that opens it in the Diff view's Commits. */ onCommit?(sha: string): void }) {
  // With onCommit, a /commit/<sha> URL opens the commit here instead of the web page.
  const parts = onCommit ? {
    ...plain,
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => { const sha = href ? shaOfUrl(href) : undefined; return sha ? <Button variant="ghost" className="ct-link ct-sha" onClick={() => onCommit(sha)}>{children}</Button> : <Anchor href={href}>{children}</Anchor> },
    code: ({ children, className }: { children?: React.ReactNode; className?: string }) => { const t = typeof children === 'string' ? children.trim() : ''; return !className && SHA.test(t) ? <Button variant="ghost" className="ct-sha" title={tl('Open this commit in the Diff view')} onClick={() => onCommit(t)}><code>{children}</code></Button> : <code className={className}>{children}</code> },
  } : plain
  const sid = useContext(RowSession)
  // not the link context here: it changes on every frame of a stream, and only the links themselves (Anchor) may re-render for that
  return <div className="md">{splitTemplates(insightToAlert(text)).map((p, i) => typeof p !== 'string'
    ? <TemplateCard key={i} t={p} onUse={sid ? () => emit('code-insert', { sessionId: sid, text: templatePrompt(p) }) : undefined} />
    : <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} components={parts as never} skipHtml urlTransform={(u) => (PR_LINK.test(u) || (onCommit && shaOfUrl(u)) || /^https?:\/\//i.test(u) || parseFileLink(u, '/') ? u : '')}>{p}</ReactMarkdown>)}</div>
})
