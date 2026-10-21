import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react'
import ReactMarkdown, { type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { containsMath, mermaidClosed, prepMath } from '../lib/md'
import { tokenizeMentions } from '../lib/mentions'
import { Icon } from './icons'
import { MermaidBlock } from './MermaidBlock'

// KaTeX and its plugins load the first time a reply has math in it.
type Plug = NonNullable<Options['remarkPlugins']>[number]
let mathLoad: Promise<{ remark: Plug; rehype: Plug }> | undefined
// trust:false (no \href, \url...); unknown commands render as source instead of throwing
const loadMath = () => (mathLoad ??= Promise.all([import('remark-math'), import('rehype-katex'), import('katex/dist/katex.min.css')])
  .then(([m, k]) => ({ remark: m.default, rehype: [k.default, { trust: false, strict: 'ignore', throwOnError: false }] as Plug })))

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

function CodeBlock({ lang, code }: { lang: string; code: string }) {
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
        <button type="button" className="btn ghost sm" onClick={copy} aria-label={copied ? 'Copied' : 'Copy code'}>
          <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre tabIndex={0}><code>{code}</code></pre>
    </div>
  )
}

/** Links open in the system browser through the preload bridge. */
/** `mentions`: Bot/crew names whose `@Name` shows as a chip (plain text only). */
export function Markdown({ text, streaming, mentions }: { text: string; streaming?: boolean; mentions?: string[] }) {
  const wantsMath = containsMath(text)
  const [math, setMath] = useState<{ remark: Plug; rehype: Plug } | null>(null)
  useEffect(() => { if (wantsMath && !math) void loadMath().then(setMath).catch(() => {}) }, [wantsMath, math])
  const withMath = wantsMath && !!math
  const src = withMath ? prepMath(text) : text
  return (
    <div className={streaming ? 'md streaming' : 'md'}>
      <ReactMarkdown
        remarkPlugins={withMath ? [remarkGfm, math.remark] : [remarkGfm]}
        rehypePlugins={withMath ? [math.rehype] : []}
        components={{
          ...(mentions && text.includes('@') ? mentionComponents(mentions) : {}),
          a: ({ href, children }) => (
            <a
              href={href}
              onClick={(e) => {
                e.preventDefault()
                if (href) void window.desktop.openExternal(href).catch(() => {})
              }}
            >
              {children}
            </a>
          ),
          pre: ({ node, children }) => {
            const code = Children.toArray(children)[0]
            const cls = isValidElement(code) ? ((code.props as { className?: string }).className ?? '') : ''
            const lang = /language-([\w+-]+)/.exec(cls)?.[1] ?? ''
            const body = textOf(children).replace(/\n$/, '')
            const block = <CodeBlock lang={lang} code={body} />
            if (lang !== 'mermaid') return block
            const end = node?.position?.end.offset ?? src.length
            return <MermaidBlock code={body} pending={!!streaming && !mermaidClosed(src, end)} source={block} />
          },
          table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
        }}
      >
        {src}
      </ReactMarkdown>
    </div>
  )
}
