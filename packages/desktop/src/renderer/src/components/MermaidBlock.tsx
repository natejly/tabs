import { useEffect, useRef, useState } from 'react'
import { errText } from '../api'
import { Modal, Button } from '../ui'
import { Icon } from './icons'
import { PanZoom } from './PanZoom'
import { t } from '../../../shared/i18n'

/** Light/dark as the app has applied it (documentElement data-theme); re-renders the diagram on change. */
function useTheme(): string {
  const read = () => document.documentElement.dataset.theme ?? 'dark'
  const [t, setT] = useState(read)
  useEffect(() => {
    const mo = new MutationObserver(() => setT(read()))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => mo.disconnect()
  }, [])
  return t
}

interface Drawn { url: string; w: number; h: number }
let queue: Promise<unknown> = Promise.resolve() // mermaid keeps global state: one render at a time
let seq = 0

/** SVG -> blob URL for an <img>: no markup from the diagram ever enters the DOM, and nothing in an image can run. */
function draw(code: string, host?: Element | null): Promise<Drawn> {
  const job = queue.then(async () => {
    const mermaid = (await import('mermaid')).default
    // read from the block itself: markdown paper is white in a dark app, so its inherited tokens differ from <html>'s
    const css = getComputedStyle(host?.isConnected ? host : document.documentElement)
    const c = (v: string) => css.getPropertyValue(v).trim()
    // An <img> can't see CSS variables, so the theme's concrete colors go in.
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', theme: 'base', flowchart: { htmlLabels: false }, fontFamily: c('--font') || 'system-ui',
      themeVariables: {
        background: c('--bg'), primaryColor: c('--surface-2'), primaryTextColor: c('--text'), primaryBorderColor: c('--border-strong'),
        lineColor: c('--text-2'), secondaryColor: c('--surface'), tertiaryColor: c('--surface'), textColor: c('--text'), mainBkg: c('--surface-2'),
        nodeBorder: c('--border-strong'), clusterBkg: c('--surface'), edgeLabelBackground: c('--bg'),
      },
    })
    await mermaid.parse(code) // throws a readable error on bad syntax
    const { svg } = await mermaid.render(`mmd-${seq++}`, code)
    const vb = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg)
    return { url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), w: vb ? Number(vb[1]) : 600, h: vb ? Number(vb[2]) : 400 }
  })
  queue = job.catch(() => {})
  return job
}
const oneLine = (e: unknown) => errText(e).split('\n').find((l) => l.trim()) ?? 'Could not draw this diagram'

/** A ```mermaid fence. `pending`: the reply is still streaming and the fence is not closed yet, so it shows as code. */
export function MermaidBlock({ code, pending, source }: { code: string; pending: boolean; source: React.ReactNode }) {
  const theme = useTheme()
  const [drawn, setDrawn] = useState<Drawn | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [showSource, setShowSource] = useState(false)
  const [big, setBig] = useState(false)
  const [copied, setCopied] = useState(false)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (pending) return
    let dead = false
    let made: string | undefined
    const t = setTimeout(() => {
      draw(code, box.current).then((d) => { made = d.url; if (dead) URL.revokeObjectURL(d.url); else { setDrawn(d); setErr(null) } }).catch((e) => !dead && setErr(oneLine(e)))
    }, 300) // debounce while the text is still changing
    return () => { dead = true; clearTimeout(t); if (made) URL.revokeObjectURL(made) }
  }, [code, pending, theme, retry])

  // hidden sentinel keeps the ref alive in source/error state (so a redraw after a fix reads paper tokens) without wrapping the fence
  if (pending || err) return <><div ref={box} hidden />{source}{err && !pending && <div className="error-text mermaid-err" role="alert">{err} <Button type="button" variant="ghost" size="sm" onClick={() => { setErr(null); setRetry((n) => n + 1) }}>{t('Retry')}</Button></div>}</>
  const copy = () => navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }).catch(() => {})
  return (
    <div ref={box} className="codeblock mermaid">
      <div className="codeblock-head">
        <span className="codeblock-lang">{t('mermaid')}</span>
        <span className="row gap">
          <Button type="button" aria-pressed={showSource} onClick={() => setShowSource((v) => !v)} variant="ghost" size="sm">{showSource ? t('Diagram') : t('Source')}</Button>
          <Button type="button" disabled={!drawn} onClick={() => setBig(true)} variant="ghost" size="sm">{t('Open larger')}</Button>
          <Button type="button" onClick={copy} aria-label={copied ? t('Copied') : t('Copy source')} variant="ghost" size="sm"><Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? t('Copied') : t('Copy')}</Button>
        </span>
      </div>
      {showSource ? <pre tabIndex={0}><code>{code}</code></pre>
        : drawn ? <div className="mermaid-img"><img src={drawn.url} width={drawn.w} height={drawn.h} alt={t('Diagram')} /></div>
        : <p className="hint mermaid-wait">{t('Drawing diagram…')}</p>}
      {big && drawn && <Modal title={t('Diagram')} size="xl" onClose={() => setBig(false)}><PanZoom url={drawn.url} w={drawn.w} h={drawn.h} alt={t('Diagram')} /></Modal>}
    </div>
  )
}
