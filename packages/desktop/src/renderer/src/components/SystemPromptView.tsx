import type { SystemPromptResponse } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner, Sec } from '../pages/common'
import { Segmented, Skeleton } from '../ui'
import { blockTitles, forRendering } from '../lib/systemPrompt'
import { Markdown } from './Markdown'

type Block = SystemPromptResponse['blocks'][number]
const approxTokens = (chars: number) => Math.ceil(chars / 4)

function Card({ title, block }: { title: string; block: Block }) {
  const [raw, setRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const copy = async () => { try { await navigator.clipboard.writeText(block.text); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ } }
  return (
    <div className="card stack gap">
      <div className="row gap wrap">
        <strong className="grow">{title}</strong>
        {block.cached && <span className="badge info">cached</span>}
        <span className="hint tnum">{block.text.length.toLocaleString()} characters · ~{approxTokens(block.text.length).toLocaleString()} tokens</span>
        <Segmented<'rendered' | 'raw'> label={`${title} view`} value={raw ? 'raw' : 'rendered'} onChange={(v) => setRaw(v === 'raw')} options={[{ value: 'rendered', label: 'Rendered' }, { value: 'raw', label: 'Raw' }]} />
        <button className="btn sm" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
      {raw
        ? <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', font: '12px/1.5 var(--font-mono, ui-monospace, monospace)', color: 'var(--text-2)' }}>{block.text}</pre>
        : <Markdown text={forRendering(block.text)} />}
    </div>
  )
}

/** Read-only view of the system prompt a Bot is sent. `agentId` fixed (the side pane): no picker and no section frame; omitted (Settings): a Bot select defaulting to the selected Bot. */
export function SystemPromptView({ agentId }: { agentId?: string }) {
  const { agents, selected } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [picked, setPicked] = useState('')
  const fallback = selected?.kind === 'bot' ? selected.id : bots[0]?.id ?? '' // derived, so a Bot list that arrives after mount still resolves
  const id = agentId ?? (picked || fallback)
  const [data, setData] = useState<SystemPromptResponse | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!id) return
    let off = false
    setData(null); setErr(null)
    api.systemPrompt(id).then((r) => !off && setData(r)).catch((e) => !off && setErr(e))
    return () => { off = true }
  }, [id])
  const copyAll = async () => { if (!data) return; try { await navigator.clipboard.writeText(data.blocks.map((b) => b.text).join('\n\n')); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ } }
  const titles = data ? blockTitles(data.blocks) : []
  const body = (
    <>
      <p className="hint">What this Bot is told before every conversation. Per-turn notes such as the clock are added to each message and are not shown. Read-only.</p>
      {!agentId && (
        <label className="row gap"><span className="item-title">Bot</span>
          <select value={id} onChange={(e) => setPicked(e.target.value)} aria-label="Bot">{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </label>
      )}
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!data && !err && <Skeleton lines={4} />}
      {data && (
        <div className="stack gap">
          <div className="row gap wrap">
            <span className="hint tnum grow">{data.chars.toLocaleString()} characters · ~{approxTokens(data.chars).toLocaleString()} tokens · {data.blocks.length} blocks</span>
            <button className="btn sm" onClick={copyAll}>{copied ? 'Copied' : 'Copy all'}</button>
          </div>
          {data.blocks.map((b, i) => <Card key={i} title={titles[i]!} block={b} />)}
        </div>
      )}
    </>
  )
  return agentId ? <div className="stack gap">{body}</div> : <Sec title="System prompt">{body}</Sec>
}
