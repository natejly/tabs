/** Told to the model only on a turn whose reply will be spoken. */
export const VOICE_PROSE_INSTRUCTION = 'This is a voice conversation. Respond as a helpful assistant talking naturally to another person: concise, never padded, but complete, with every requested fact, number and step. No filler, preamble or acknowledgement phrases. No bullet points, lists, headings, markdown, code blocks, or symbols; use natural conversational prose that sounds right read aloud. Text shown in chat may use formatting, but anything spoken must be plain prose.'

/** What a fenced code block becomes when it is read aloud. */
export const SPOKEN_CODE = "there's a code block in the chat."

const HEAR = /\b(say it|say that|read (that|this|it) out loud|read aloud|out loud|speak (that|this|it))\b/i

/** The owner asked to hear the reply. */
export const wantsSpokenReply = (text: string): boolean => HEAR.test(text)

function sentence(raw: string): string {
  const t = raw.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}

function joinList(items: string[]): string {
  const parts = items.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean)
  if (!parts.length) return ''
  const short = parts.every((p) => !/[.!?]/.test(p) && p.split(' ').length <= 12)
  if (!short) return parts.map(sentence).join(' ')
  if (parts.length === 1) return sentence(parts[0]!)
  if (parts.length === 2) return sentence(`${parts[0]} and ${parts[1]}`)
  return sentence(`${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`)
}

const LIST = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/

/** How much of a voice-thread reply is spoken: as much as the answer needs; the caps only stop a runaway reply. */
export const SPOKEN_SENTENCES = 8
export const SPOKEN_WORDS = 160

/** The part of a reply that is read aloud. Later sentences stay in the thread only if they fit this. */
export function takeSpoken(text: string): string {
  const clean = toSpeakable(text)
  if (!clean) return ''
  const parts = clean.split(/(?<=[.!?])\s+/)
  let out = ''
  for (const part of parts) {
    if (!part.trim()) continue
    const next = out ? `${out} ${part}` : part
    const words = next.split(/\s+/).filter(Boolean)
    if (words.length > SPOKEN_WORDS) {
      const cut = words.slice(0, SPOKEN_WORDS).join(' ')
      return /[.!?]$/.test(cut) ? cut : `${cut}.`
    }
    out = next
    if (out.split(/(?<=[.!?])\s+/).length >= SPOKEN_SENTENCES) break
  }
  return out
}

/** Markdown and leftover symbols removed so the text can be read aloud. */
export function toSpeakable(text: string): string {
  let s = text.replace(/\r\n/g, '\n')
  s = s.replace(/```[\s\S]*?```/g, `\n${SPOKEN_CODE}\n`)
  s = s.replace(/```[\s\S]*$/g, `\n${SPOKEN_CODE}\n`)
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  s = s.replace(/\[([^\]]+)\]/g, '$1')
  s = s.replace(/^\s*([-*_])\1{2,}\s*$/gm, '')
  s = s.replace(/^\s*\|.*$/gm, '')
  s = s.replace(/^\s{0,3}#{1,6}\s+(.*)$/gm, (_, t: string) => sentence(t))
  s = s.replace(/^\s{0,3}>\s?(.*)$/gm, (_, t: string) => sentence(t))
  const lines = s.split('\n')
  const out: string[] = []
  let items: string[] = []
  const flush = () => { if (items.length) { out.push(joinList(items)); items = [] } }
  for (const line of lines) {
    const m = LIST.exec(line)
    if (m) items.push(m[1] ?? '')
    else { flush(); out.push(line) }
  }
  flush()
  s = out.join('\n')
  s = s.replace(/`([^`]*)`/g, '$1')
  s = s.replace(/~~([^~]*)~~/g, '$1')
  s = s.replace(/\*\*([^*]*)\*\*/g, '$1')
  s = s.replace(/__([^_]*)__/g, '$1')
  s = s.replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1$2')
  s = s.replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?]|$)/g, '$1$2')
  s = s.replace(/https?:\/\/\S+/g, 'link')
  s = s.replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, '')
  s = s.replace(/[*#`~|]/g, '')
  s = s.replace(/(^|[^\w])_|_(?=[^\w]|$)/g, '$1')
  s = s.replace(/\s+/g, ' ').trim()
  return s
}
