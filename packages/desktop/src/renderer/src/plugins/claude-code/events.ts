import type { CodeEvent, Entry } from '@boathouse/protocol'

const clock = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s` }

/**
 * Session events -> chat entries, so the activity stream reuses groupEntries / ToolGroup / Markdown.
 * A tool_use and its tool_result become one tool_call (done / error); an unanswered tool_use is running,
 * or cancelled once the session is no longer live (nothing will ever answer it).
 */
export function eventsToEntries(events: CodeEvent[], agentId: string, sessionId: string, live = true): Entry[] {
  const out: Entry[] = []
  const calls = new Map<string, Entry>()
  const base = (e: CodeEvent) => ({ seq: e.seq, updatedSeq: e.seq, entryId: `code:${sessionId}:${e.seq}`, agentId, sessionId, createdAt: e.at })
  for (const e of events) {
    switch (e.kind) {
      case 'text': out.push({ ...base(e), ...(e.parent ? { entryId: `code:${sessionId}:${e.seq}:sub` } : {}), body: { kind: 'assistant_text', text: e.text, streaming: false } }); break
      case 'thinking': out.push({ ...base(e), body: { kind: 'thinking', summary: e.text, streaming: false } }); break
      case 'note': {
        const role = /^(?:owner(?: \(queued\))?|orchestrator|nate):\s*([\s\S]*)$/i.exec(e.text)
        out.push(role
          ? { ...base(e), ...(e.uuid ? { entryId: `code:${sessionId}:${e.seq}:u:${e.uuid}` } : {}), body: { kind: 'user_message', text: role[1] ?? '', initiator: 'user' } }
          : { ...base(e), body: { kind: 'notice', text: e.text } })
        break
      }
      case 'result': out.push({ ...base(e), body: { kind: 'notice', text: `Finished · $${e.costUsd.toFixed(2)} · ${e.turns} ${e.turns === 1 ? 'turn' : 'turns'} · ${clock(e.durationMs)}${e.subtype && e.subtype !== 'success' ? ` · ${e.subtype}` : ''}` } }); break
      case 'tool_use': {
        const entry: Entry = { ...base(e), ...(e.parent ? { entryId: `code:${sessionId}:${e.seq}:sub` } : {}), body: { kind: 'tool_call', toolUseId: e.id, name: e.name, input: typeof e.input === 'string' ? { text: e.input } : e.input ?? {}, status: live ? 'running' : 'cancelled', startedAt: e.at } }
        calls.set(e.id, entry); out.push(entry); break
      }
      case 'tool_result': {
        const c = calls.get(e.toolUseId)
        if (c && c.body.kind === 'tool_call') {
          c.body.status = e.isError ? 'error' : 'done'; c.body.output = e.tail; c.body.endedAt = e.at; c.updatedSeq = e.seq
        }
        break
      }
      default: break // status events only drive the header chip
    }
  }
  return out
}
