import React from 'react' // classic-JSX runners (bare tsx --test) need it in scope; the app build uses the automatic runtime
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/**
 * Markdown for worker text. The chat Markdown turns links and images into chips that ask the server for favicons, and a hostile worker can put
 * data in a domain name that way with no click. Here a link is its text, an image is its alt text, raw HTML is not rendered, and nothing fetches.
 */
const plain = { a: ({ children }: { children?: React.ReactNode }) => <span className="ct-link">{children}</span>, img: ({ alt }: { alt?: string }) => <span className="ct-link">{alt ? `[image: ${alt}]` : '[image]'}</span> }
/** memo: a settled block keeps its text, so the 80 ms stream frames re-parse only the block that is growing. */
export const PlainMarkdown = React.memo(function PlainMarkdown({ text }: { text: string }) {
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={plain as never} skipHtml urlTransform={() => ''}>{text}</ReactMarkdown></div>
})
