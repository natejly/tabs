import type { Agent, MateColor, MateShape } from '@boathouse/protocol'

export interface Starter { id: string; name: string; role: string; shape: MateShape; color: MateColor; seed: number; job: string }
/** The six starters. `id` is the server's template id; shape and color are the look the server gives the Bot (avatar.mate). */
export const STARTERS: Starter[] = [
  { id: 'research', name: 'Kite', role: 'Research', shape: 'triangle', color: 'sky', seed: 5, job: 'Finds, reads and compares sources, and shows where it got them.' },
  { id: 'coding', name: 'Clover', role: 'Coding', shape: 'flower', color: 'mint', seed: 9, job: 'Reads your code, makes the change and runs the tests.' },
  { id: 'voice', name: 'Drip', role: 'Voice', shape: 'drop', color: 'coral', seed: 14, job: 'Talk to it out loud and it talks back, hands free.' },
  { id: 'calendar', name: 'Hex', role: 'Calendar', shape: 'hex', color: 'butter', seed: 21, job: 'Keeps your week straight and finds time that works. Needs Google Calendar.' },
  { id: 'inbox', name: 'Moss', role: 'Inbox', shape: 'blob', color: 'pink', seed: 30, job: 'Sorts your mail and drafts replies. Sends wait for your OK.' },
  { id: 'writing', name: 'Bloom', role: 'Writing', shape: 'circle', color: 'lavender', seed: 40, job: 'Drafts, edits and tightens anything you write.' },
]
export const DEFAULT_PICKS = ['research', 'coding', 'inbox']

/** Only the starters this server can make (an older server lacks the newer templates). */
export const offered = (templates: { id: string }[]): Starter[] => STARTERS.filter((s) => templates.some((t) => t.id === s.id))
export const toggle = (sel: string[], id: string): string[] => (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id])
export const startLabel = (n: number): string => (n === 0 ? 'Start with just Pebble' : `Start with ${n} ${n === 1 ? 'Bot' : 'Bots'}`)
export const crewLine = (names: string[]): string => (names.length === 0 ? 'Nobody picked. I can work alone, and you can add Bots any time.' : `Crew: Pebble, ${names.join(', ')}.`)

export interface StarterResult { id: string; ok: boolean; agent?: Agent; error?: string }
/** Split the server's per-Bot results: the ids that need another try keep their selection, and the message names who failed and why. */
export function startReport(results: StarterResult[], starters: Starter[] = STARTERS): { made: string[]; failed: string[]; message: string | null } {
  const name = (id: string) => starters.find((s) => s.id === id)?.name ?? id
  const made = results.filter((r) => r.ok).map((r) => r.id)
  const bad = results.filter((r) => !r.ok)
  const failed = bad.map((r) => r.id)
  const message = bad.length
    ? `Could not make ${bad.map((r) => `${name(r.id)}${r.error ? ` (${r.error})` : ''}`).join(', ')}.${made.length ? ` ${made.map(name).join(', ')} ${made.length === 1 ? 'is' : 'are'} ready.` : ''} Try again, or skip them.`
    : null
  return { made, failed, message }
}
