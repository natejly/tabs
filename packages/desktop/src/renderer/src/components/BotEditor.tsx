import { DEFAULT_MODEL } from '@grokbot/protocol'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'

export function BotEditor() {
  const { editor, setEditor, agents, settings, refreshAgents, select, removeAgent } = useApp()
  const existing = editor?.agent
  const isRoom = editor?.mode === 'room'
  const [name, setName] = useState(existing?.name ?? '')
  const [emoji, setEmoji] = useState(existing?.emoji ?? (isRoom ? '💬' : '🤖'))
  const [color, setColor] = useState(existing?.color ?? '#2f6feb')
  const [instructions, setInstructions] = useState(existing?.instructions ?? '')
  const [model, setModel] = useState(existing?.model ?? settings.model ?? DEFAULT_MODEL)
  const [members, setMembers] = useState<string[]>(existing?.memberAgentIds ?? [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const first = useRef<HTMLInputElement>(null)

  useEffect(() => { first.current?.focus() }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setEditor(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setEditor])

  if (!editor) return null
  const candidates = agents.filter((a) => a.kind === 'bot')

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (isRoom && members.length < 1) { setErr('Pick at least one member'); return }
    setBusy(true)
    setErr(null)
    try {
      const input = {
        name: name.trim(), emoji, color, instructions, model,
        ...(isRoom ? { kind: 'room' as const, memberAgentIds: members } : {}),
      }
      const saved = existing ? await api.updateAgent(existing.id, input) : await api.createAgent({ kind: editor.mode, ...input })
      await refreshAgents()
      setEditor(null)
      if (!existing) select(saved.id)
    } catch (e2) {
      setErr(errText(e2))
      setBusy(false)
    }
  }

  const del = async () => {
    if (!existing || !confirm(`Delete ${existing.name}? Its transcript will be removed.`)) return
    try {
      await api.deleteAgent(existing.id)
      removeAgent(existing.id)
      await refreshAgents()
      setEditor(null)
    } catch (e) {
      setErr(errText(e))
    }
  }

  const title = `${existing ? 'Edit' : 'New'} ${isRoom ? 'group chat' : 'Bot'}`
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditor(null) }}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="editor-title" onSubmit={submit}>
        <h2 id="editor-title">{title}</h2>
        <label>Name
          <input ref={first} required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="row gap">
          <label>Emoji
            <input className="narrow" value={emoji} maxLength={8} onChange={(e) => setEmoji(e.target.value)} />
          </label>
          <label>Color
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
          </label>
        </div>
        {isRoom ? (
          <fieldset>
            <legend>Members</legend>
            {candidates.map((a) => (
              <label key={a.id} className="check">
                <input
                  type="checkbox"
                  checked={members.includes(a.id)}
                  onChange={(e) => setMembers((m) => e.target.checked ? [...m, a.id] : m.filter((x) => x !== a.id))}
                />
                {a.emoji} {a.name}
              </label>
            ))}
          </fieldset>
        ) : (
          <>
            <label>Instructions
              <textarea rows={6} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
            </label>
            <label>Model
              <input value={model} onChange={(e) => setModel(e.target.value)} />
            </label>
          </>
        )}
        {err && <div className="error-text" role="alert">{err}</div>}
        <div className="row gap end">
          {existing && !existing.isMain && <button type="button" className="btn danger" onClick={del}>Delete</button>}
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => setEditor(null)}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>{existing ? 'Save' : 'Create'}</button>
        </div>
      </form>
    </div>
  )
}
