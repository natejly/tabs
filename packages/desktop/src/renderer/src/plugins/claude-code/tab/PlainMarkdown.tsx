import React from 'react' // classic-JSX runners (bare tsx --test) need it in scope; the app build uses the automatic runtime
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SHA, shaOfUrl } from './diffNav'
import { useContext } from 'react'
import { PR_LINK, PrLink } from '../../pulls/PrLink'
import { RowSession } from './ToolThumbs'
import { Blockquote, CodeBlock, MdTable, TemplateCard, headingComponent, textOf } from '../../../components/Markdown'
import { insightToAlert, splitTemplates, templatePrompt } from '../../../lib/mdActions'
import { emit } from '../../../lib/bus'
import { t as tl } from '../../../../../shared/i18n'
import { Button } from '../../../ui'

/**
 * Markdown for worker text. The chat Markdown turns links and images into chips that ask the server for favicons, and a hostile worker can put
 * data in a domain name that way with no click. Here a link is its text, an image is its alt text, raw HTML is not rendered, and nothing fetches.
 */
/** Only a GitHub pull request address stays a link (no favicon fetch, fixed host); every other link is its text. */
const Anchor = ({ href, children }: { href?: string; children?: React.ReactNode }) => {
  const sid = useContext(RowSession)
  return href && PR_LINK.test(href) ? <PrLink href={href} sessionId={sid}>{children}</PrLink> : <span className="ct-link">{children}</span>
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
  // A link still draws as its text. With onCommit, a /commit/<sha> URL keeps its href only so the sha can be read from it: it is never rendered as a link.
  const parts = onCommit ? {
    ...plain,
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => { const sha = href ? shaOfUrl(href) : undefined; return sha ? <Button variant="ghost" className="ct-link ct-sha" onClick={() => onCommit(sha)}>{children}</Button> : <Anchor href={href}>{children}</Anchor> },
    code: ({ children, className }: { children?: React.ReactNode; className?: string }) => { const t = typeof children === 'string' ? children.trim() : ''; return !className && SHA.test(t) ? <Button variant="ghost" className="ct-sha" title={tl('Open this commit in the Diff view')} onClick={() => onCommit(t)}><code>{children}</code></Button> : <code className={className}>{children}</code> },
  } : plain
  const sid = useContext(RowSession)
  return <div className="md">{splitTemplates(insightToAlert(text)).map((p, i) => typeof p !== 'string'
    ? <TemplateCard key={i} t={p} onUse={sid ? () => emit('code-insert', { sessionId: sid, text: templatePrompt(p) }) : undefined} />
    : <ReactMarkdown key={i} remarkPlugins={[remarkGfm]} components={parts as never} skipHtml urlTransform={(u) => (PR_LINK.test(u) || (onCommit && shaOfUrl(u)) ? u : '')}>{p}</ReactMarkdown>)}</div>
})
