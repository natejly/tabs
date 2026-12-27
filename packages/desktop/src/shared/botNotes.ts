/**
 * What happened to a Bot's tabs outside its own call (a download the owner was asked about, declined or refused; a popup that opened as a tab), kept as short text lines until the Bot's next
 * browser action drains them (relay method Boathouse.notes). Text only: file names and hosts the page chose are cut and flattened, and nothing here is ever page content.
 */
export const MAX_NOTES = 10
const MAX_NOTE_CHARS = 200
const oneLine = (v: unknown, n: number): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

export class BotNotes {
  private by = new Map<string, string[]>()
  push(agentId: string, line: string): void {
    const l = this.by.get(agentId) ?? []
    l.push(oneLine(line, MAX_NOTE_CHARS))
    if (l.length > MAX_NOTES) l.shift()
    this.by.set(agentId, l)
  }
  /** Everything since the last call, oldest first. */
  drain(agentId: string): string[] { const l = this.by.get(agentId) ?? []; this.by.delete(agentId); return l }
}

/** The lines a download can leave. `why` is ours (a fixed reason), never the page's. */
export const downloadNote = (state: 'asked' | 'declined' | 'saved' | 'blocked' | 'failed', name: string, why = ''): string => {
  const n = `"${oneLine(name, 60).replace(/[^\w .()+-]/g, '_') || 'a file'}"` // the name is the page's: only plain filename characters reach the model
  switch (state) {
    case 'asked': return `Download: the page offered ${n}. The owner is being asked whether to save it; read the downloads action later to see if it was saved.`
    case 'declined': return `Download: the owner declined to save ${n}. Do not try again; tell the owner what you needed it for.`
    case 'saved': return `Download: ${n} was saved. The downloads action gives its path.`
    case 'failed': return `Download: ${n} did not finish downloading${why ? ` (${why})` : ''}.`
    case 'blocked': return `Download: ${n} was not saved${why ? ` (${why})` : ''}.`
  }
}
/** Why a download is refused, or stopped on the way: a fixed phrase for each case. */
export const BLOCKED = { size: 'larger than it said, or over 1 GiB without saying so', disk: 'not enough free disk space', busy: 'the owner already has downloads waiting to be answered', scheme: 'only web addresses can be saved' } as const
