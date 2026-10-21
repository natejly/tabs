import type { ImageInput } from '@grokbot/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useActivePanelItem, useApp } from '../context'
import { COMMANDS, findCommand, matchCommands, modelChoices, parseCommand, type PaneTab } from '../lib/commands'
import { prepareImage } from '../lib/image'
import { Banner, Tip } from '../ui'
import { ContextBar } from './ContextBar'
import { useProviders } from './ModelSelect'
import { Icon } from './icons'

const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

type Item = { key: string; left: string; right: string; pick(run: boolean): void }
const NATIVE_AUTOSIZE = typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content')

export function Composer({ agentId, ctxTick, agentName, busy, halted, onNewChat, onPane }: {
  agentId: string
  ctxTick: number
  agentName: string
  busy: boolean
  halted: boolean
  onNewChat(): void
  onPane(tab: PaneTab): void
}) {
  const { agents, advancedMode, setEditor } = useApp()
  const viewing = useActivePanelItem(agentId)
  const [text, setText] = useState('')
  const [images, setImages] = useState<ImageInput[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [idx, setIdx] = useState(0)
  const [closed, setClosed] = useState(false)
  const [armed, setArmed] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const last = useRef<{ text: string; images: ImageInput[] } | null>(null)

  useEffect(() => { area.current?.focus() }, [agentId])
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 2500); return () => clearTimeout(t) }, [toast])
  useEffect(() => { setIdx(0); setClosed(false) }, [text])

  // Slash commands: popup while typing "/name" (no space yet); unknown names fall through to a plain message on a second Enter.
  const typing = /^\/[\w-]*$/.test(text)
  const matches = typing ? matchCommands(text.slice(1), advancedMode) : []
  const parsed = parseCommand(text)
  const cmd = parsed ? findCommand(parsed.name, advancedMode) : undefined
  const unknown = !!parsed && !cmd && matches.length === 0
  // "/model <typed>": autocomplete from the server's real model list (connected providers only).
  const { list: providers } = useProviders()
  const allModels = (providers ?? []).filter((p) => p.connected).flatMap((p) => p.models.map((m) => ({ id: m.id, label: `${m.label} · ${p.name}` })))
  const modelArg = advancedMode ? /^\/model\s+(\S*)$/i.exec(text) : null
  const choices = modelArg ? modelChoices(allModels, modelArg[1]!) : []
  const items: Item[] = modelArg
    ? choices.map((m) => ({ key: m.id, left: m.id === 'default' ? 'default' : m.id, right: m.label, pick: () => setText(`/model ${m.id}`) }))
    : matches.map((c) => ({ key: c.name, left: `/${c.name}${c.args ? ` ${c.args}` : ''}`, right: c.description, pick: (run) => pickCommand(c, run) }))
  const popup = (typing || !!modelArg) && !closed && items.length > 0
  const listId = 'slash-list'
  const runCommand = async (c: (typeof COMMANDS)[number], args: string) => {
    setText('')
    try {
      await c.run(args, {
        newChat: onNewChat, stop: () => api.interrupt(agentId), openPane: onPane, showHelp: () => setText('/'),
        remember: (t, shared) => api.remember(agentId, t, shared), notify: setToast,
        edit: () => { const a = agents.find((x) => x.id === agentId); if (a) setEditor({ mode: a.kind, agent: a }) },
        setModel: (m) => api.updateAgent(agentId, { model: m }),
        models: async () => (await api.providers()).filter((p) => p.connected).flatMap((p) => p.models.map((m) => ({ id: m.id, label: `${m.label} · ${p.name}` }))),
      })
    } catch (e) { setError(errText(e)); setText(text) }
  }
  useLayoutEffect(() => {
    const el = area.current
    if (!el || NATIVE_AUTOSIZE) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [text])

  const addFiles = async (files: File[]) => {
    const imgs = files.filter((f) => IMAGE_TYPES.includes(f.type))
    if (!imgs.length) return
    try {
      const added = await Promise.all(imgs.map(prepareImage))
      setImages((cur) => [...cur, ...added])
    } catch (e) { setError(errText(e)) }
  }

  const submit = async (payload: { text: string; images: ImageInput[] }) => {
    setSending(true)
    setError(null)
    last.current = payload
    try {
      await api.sendPrompt(agentId, payload.text, payload.images, viewing ? { kind: viewing.type, id: viewing.id } : undefined)
      last.current = null
    } catch (e) {
      setError(errText(e))
      // Put the message back so nothing is lost.
      setText((cur) => cur || payload.text)
      setImages((cur) => (cur.length ? cur : payload.images))
    } finally { setSending(false) }
  }

  const send = () => {
    if (cmd && parsed) return void runCommand(cmd, parsed.args)
    if (unknown && armed !== text) return setArmed(text)
    const t = text.trim()
    if ((!t && images.length === 0) || sending || halted) return
    const payload = { text: t, images }
    setText('')
    setImages([])
    void submit(payload)
  }
  const pickCommand = (c: (typeof COMMANDS)[number], run: boolean) => {
    if (c.args || !run) { setText(`/${c.name} `); area.current?.focus() } else void runCommand(c, '')
  }
  const stop = () => api.interrupt(agentId).catch((e) => setError(errText(e)))

  const hasContent = text.trim().length > 0 || images.length > 0
  const showStop = busy && !hasContent
  const stoppedMsg = error && /stopped/i.test(error)

  return (
    <div className="composer-wrap">
      {error && (
        <Banner
          kind={stoppedMsg ? 'warn' : 'error'}
          onDismiss={() => setError(null)}
          onRetry={!stoppedMsg && last.current ? () => {
            const p = last.current!
            setText((cur) => (cur === p.text ? '' : cur))
            setImages((cur) => (cur === p.images || cur.length === p.images.length ? [] : cur))
            void submit(p)
          } : undefined}
        >
          {error}
        </Banner>
      )}
      {toast && <div className="toast-region" role="status"><div className="toast">{toast}</div></div>}
      {popup && (
        <ul id={listId} className="slash-pop" role="listbox" aria-label="Commands">
          {items.map((it, i) => (
            <li key={it.key} id={`slash-${i}`} role="option" aria-selected={i === idx} className={i === idx ? 'sel' : ''}
              onMouseMove={() => setIdx(i)} onMouseDown={(e) => { e.preventDefault(); it.pick(true) }}>
              <span className="mono">{it.left}</span>
              <span className="hint truncate">{it.right}</span>
            </li>
          ))}
        </ul>
      )}
      {unknown && <div className="hint slash-hint" role="status">Unknown command — press Enter again to send as a message</div>}
      <form
        className={`composer${dragging ? ' dragging' : ''}`}
        onSubmit={(e) => { e.preventDefault(); send() }}
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void addFiles([...e.dataTransfer.files]) }}
      >
        {images.length > 0 && (
          <div className="attachments">
            {images.map((im, i) => (
              <span className="attachment" key={i}>
                <img alt={`Attachment ${i + 1}`} src={`data:${im.mediaType};base64,${im.dataBase64}`} />
                <Tip label="Remove" side="top"><button type="button" aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((c) => c.filter((_, j) => j !== i))}>
                  <Icon name="x" size={10} />
                </button></Tip>
              </span>
            ))}
          </div>
        )}
        <div className="composer-row">
          <Tip label="Attach images" side="top"><button type="button" className="btn ghost icon" aria-label="Attach image" disabled={halted} onClick={() => fileInput.current?.click()}>
            <Icon name="attach" />
          </button></Tip>
          <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(',')} multiple hidden
            onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
          <textarea
            ref={area} aria-label="Message" aria-controls={popup ? listId : undefined} aria-activedescendant={popup && items[idx] ? `slash-${idx}` : undefined} rows={1} value={text} disabled={halted}
            placeholder={halted ? 'Stopped' : `Message ${agentName}…`}
            onChange={(e) => { setText(e.target.value); if (e.target.value) api.prewarm(agentId) }}
            onFocus={() => api.prewarm(agentId)}
            onPaste={(e) => {
              const files = [...e.clipboardData.files]
              if (files.some((f) => IMAGE_TYPES.includes(f.type))) { e.preventDefault(); void addFiles(files) }
            }}
            onKeyDown={(e) => {
              if (popup) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); return }
                if (e.key === 'Escape') { e.preventDefault(); setClosed(true); return }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing)) { e.preventDefault(); items[idx]!.pick(e.key === 'Enter'); return }
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
            }}
          />
          {showStop ? (
            <Tip label="Stop (⌘.)" side="top"><button type="button" className="btn danger primary icon send" onClick={stop} aria-label="Stop">
              <Icon name="stop" size={14} />
            </button></Tip>
          ) : (
            <Tip label={busy ? 'Queue message (Enter)' : 'Send (Enter)'} side="top"><button type="submit" className="btn primary icon send" disabled={sending || halted || !hasContent}
              aria-label={busy ? 'Queue message' : 'Send'}>
              <Icon name="send" />
            </button></Tip>
          )}
        </div>
      </form>
      {advancedMode && <ContextBar agentId={agentId} tick={ctxTick} onNewChat={onNewChat} />}
    </div>
  )
}
