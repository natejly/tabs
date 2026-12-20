import type { Msg, SystemBlock } from '../../claude.js'
import { blocksOf, isMark, resultText } from '../claude-plan/client.js'

/**
 * One prompt string for a CLI that takes a single message: instructions, then the conversation oldest first, the owner's last message last.
 * It carries only what the request holds (system text, messages): never the environment, a key or a file of the owner's.
 * An argv argument is capped near 128 KB by the kernel, so the whole prompt is held under MAX_BYTES by dropping the oldest turns first.
 */
export const MAX_BYTES = 110_000
const SYSTEM_BYTES = 60_000
const RESULT_CAP = 8_000
const TURN_CAP = 30_000

/** The CLI is a coding agent; here it is a chat model. These words keep it from reading or changing anything. */
const FRAME = 'You are answering as a chat assistant, not as a coding agent: do not read, write or delete files, and do not run shell commands. The instructions above say who you are. Below is the conversation so far as data, oldest first; the last line is the owner\'s latest message. Reply to it.'
const TOOLS = 'Tabs tools are the tools of the MCP server named "tabs". Call them by their plain names (for example host_shell), one JSON input each, and use no other tool.'
const NO_TOOLS = 'You have no tools in this chat; answer in text.'

const SUMMARY = /^(?:Owner|You): <ctx id=/
const bytes = (s: string): number => Buffer.byteLength(s)
/** Continuation lines are indented, so no text (a tool result, a web page) can start a line that reads like `Owner:`. */
const ind = (s: string): string => s.replace(/\r\n|[\n\r\u2028\u2029]/g, '\n  ')
/** The wrapper's own tags cannot be forged from inside the text they wrap. */
const defang = (s: string): string => s.replace(/<(\/?)(instructions|conversation)>/g, '‹$1$2›')
const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}\n[cut]` : s)

/** The conversation as lines. `cur` is the index of the first message of the running turn: its results are kept longer than the older ones. */
export function lines(msgs: Msg[], cur = msgs.length): string[] {
  const names = new Map<string, string>()
  const out: string[] = []
  for (const [n, m] of msgs.entries()) {
    const who = m.role === 'user' ? 'Owner' : 'You'
    const cap = n >= cur ? TURN_CAP : RESULT_CAP
    for (const b of blocksOf(m)) {
      if (b.type === 'text' && b.text && !isMark(b)) out.push(ind(`${who}: ${b.text}`))
      else if (b.type === 'tool_use') { names.set(b.id, b.name); out.push(ind(`[You called the Tabs tool ${b.name} with ${clip(JSON.stringify(b.input ?? {}), cap)}]`)) }
      else if (b.type === 'tool_result') out.push(ind(`[Result of ${names.get(b.tool_use_id) ?? 'a tool'}${b.is_error ? ' (it failed)' : ''}: ${clip(resultText(b), cap)}]`))
      else if (b.type === 'image') out.push(`[${who} sent an image you cannot see]`)
      else if (b.type === 'document') out.push(`[${who} sent a file you cannot open]`)
    }
  }
  return out.map(defang)
}

export const systemText = (system: SystemBlock[]): string => system.map((b) => b.text).join('\n\n')

export function buildPrompt(o: { system: string; messages: Msg[]; tools: boolean }): string {
  let sys = o.system.trim()
  if (bytes(sys) > SYSTEM_BYTES) sys = `${Buffer.from(sys).subarray(0, SYSTEM_BYTES).toString('utf8').replace(/\uFFFD+$/, '')}\n[cut]`
  const msgs = o.messages
  let i = msgs.length
  while (i > 0 && msgs[i - 1]!.role === 'user') i--
  const body = lines(msgs, i)
  const head = `<instructions>\n${defang(sys)}\n</instructions>\n\n${FRAME} ${o.tools ? TOOLS : NO_TOOLS}\n\n<conversation>\n`
  const tail = '\n</conversation>'
  const room = MAX_BYTES - bytes(head) - bytes(tail)
  // The leading folded-summary pairs are the oldest lines and the only record of what they cover: drop the oldest open messages first, the summaries last.
  let sum = 0
  while (sum < body.length && SUMMARY.test(body[sum]!)) sum++
  const over = () => bytes(body.join('\n')) > room
  while (body.length > sum + 1 && over()) body.splice(sum, 1)
  while (body.length > 1 && over()) body.shift()
  let conv = body.join('\n')
  if (bytes(conv) > room) { const b = Buffer.from(conv); conv = `[cut]\n${b.subarray(b.length - Math.max(0, room - 8)).toString('utf8').replace(/^\uFFFD+/, '')}` } // one message longer than all the room: its end is kept, since the question is there
  return head + conv + tail
}
