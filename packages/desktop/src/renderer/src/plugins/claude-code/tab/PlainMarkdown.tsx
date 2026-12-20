import React from 'react' // classic-JSX runners (bare tsx --test) need it in scope; the app build uses the automatic runtime
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SHA, shaOfUrl } from './diffNav'

/**
 * Markdown for worker text. The chat Markdown turns links and images into chips that ask the server for favicons, and a hostile worker can put
 * data in a domain name that way with no click. Here a link is its text, an image is its alt text, raw HTML is not rendered, and nothing fetches.
 */
const plain = { a: ({ children }: { children?: React.ReactNode }) => <span className="ct-link">{children}</span>, img: ({ alt }: { alt?: string }) => <span className="ct-link">{alt ? `[image: ${alt}]` : '[image]'}</span> }
/** memo: a settled block keeps its text, so the 80 ms stream frames re-parse only the block that is growing. */
export const PlainMarkdown = React.memo(function PlainMarkdown({ text, onCommit }: { text: string; /** A commit sha in the text (inline code, or a forge /commit/ link) becomes a button that opens it in the Diff view's Commits. */ onCommit?(sha: string): void }) {
  // A link still draws as its text. With onCommit, a /commit/<sha> URL keeps its href only so the sha can be read from it: it is never rendered as a link.
  const parts = onCommit ? {
    ...plain,
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => { const sha = href ? shaOfUrl(href) : undefined; return sha ? <button type="button" className="ct-link ct-sha" onClick={() => onCommit(sha)}>{children}</button> : <span className="ct-link">{children}</span> },
    code: ({ children, className }: { children?: React.ReactNode; className?: string }) => { const t = typeof children === 'string' ? children.trim() : ''; return !className && SHA.test(t) ? <button type="button" className="ct-sha" title="Open this commit in the Diff view" onClick={() => onCommit(t)}><code>{children}</code></button> : <code className={className}>{children}</code> },
  } : plain
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={parts as never} skipHtml urlTransform={onCommit ? (u) => (shaOfUrl(u) ? u : '') : () => ''}>{text}</ReactMarkdown></div>
})
