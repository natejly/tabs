import type { SystemPromptResponse } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { ErrorBanner, Sec } from '../pages/common'
import { Segmented, Skeleton, Button, Select } from '../ui'
import { blockTitles, forRendering } from '../lib/systemPrompt'
import { Markdown } from './Markdown'
import { t, localeTag } from '../../../shared/i18n'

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
        {block.cached && <span className="badge info">{t('cached')}</span>}
        <span className="hint tnum">{t('{v0} characters · ~{v1} tokens', { v0: block.text.length.toLocaleString(localeTag()), v1: approxTokens(block.text.length).toLocaleString(localeTag()) })}</span>
        <Segmented<'rendered' | 'raw'> label={`${title} view`} value={raw ? 'raw' : 'rendered'} onChange={(v) => setRaw(v === 'raw')} options={[{ value: 'rendered', label: t('Rendered') }, { value: 'raw', label: t('Raw') }]} />
        <Button onClick={copy} size="sm">{copied ? t('Copied') : t('Copy')}</Button>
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
      <p className="hint">{t('What this Bot is told before every conversation. Per-turn notes such as the clock are added to each message and are not shown. Read-only.')}</p>
      {!agentId && (
        <label className="row gap"><span className="item-title">{t('Bot')}</span>
          <Select label={t('Bot')} className="inline" value={id} onChange={setPicked} options={bots.map((a) => ({ value: a.id, label: a.name }))} />
        </label>
      )}
      <ErrorBanner error={err} onDismiss={() => setErr(null)} />
      {!data && !err && <Skeleton lines={4} />}
      {data && (
        <div className="stack gap">
          <div className="row gap wrap">
            <span className="hint tnum grow">{t('{v0} characters · ~{v1} tokens · {length} blocks', { v0: data.chars.toLocaleString(localeTag()), v1: approxTokens(data.chars).toLocaleString(localeTag()), length: data.blocks.length })}</span>
            <Button onClick={copyAll} size="sm">{copied ? t('Copied') : t('Copy all')}</Button>
          </div>
          {data.blocks.map((b, i) => <Card key={i} title={titles[i]!} block={b} />)}
        </div>
      )}
    </>
  )
  return agentId ? <div className="stack gap">{body}</div> : <Sec title={t('System prompt')}>{body}</Sec>
}
