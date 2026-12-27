/** `POST /api/memories/import/preview`: a paste split into lines. Nothing is saved; `row` is what each ticked line is sent back with, `next` is where the part after this one starts. */
export interface MemoryImportPreview {
  lines: { text: string; aside?: boolean; cut?: boolean; skip?: 'saved' | 'secret' }[]
  more: number
  next?: number
  row: { scope: 'bot' | 'owner'; agentId: string; source: string }
}

/** Sent to another assistant, so it is one fixed text, not interface copy: the server's parser expects the list it asks for. */
export const IMPORT_PROMPT = `List everything you know about me, so I can move it to another assistant. Use your saved memories, my custom instructions and our past chats: my name, location, work, family, projects, tools, interests, and how I like you to answer.

- Write one fact per line and start each line with "- ".
- Make each line clear on its own and shorter than 250 characters, like "Lives in Denver" or "Prefers short answers".
- Only include what I told you or what you saved. Do not guess.
- Leave out passwords, keys, card numbers and other secrets.
- Put the whole list in one code block, with nothing before or after it.`

/** What the owner starts with ticked: the list itself, not the words around it, and nothing that cannot be saved. */
export const startTicked = (p: MemoryImportPreview): Set<number> => new Set(p.lines.flatMap((l, i) => (l.skip || l.aside ? [] : [i])))

/** The ticked lines as the JSON lines `POST /api/memories/import` takes. */
export const importBody = (p: MemoryImportPreview, ticked: ReadonlySet<number>, now = Date.now()): string =>
  p.lines.filter((l, i) => ticked.has(i) && !l.skip).map((l) => JSON.stringify({ ...p.row, text: l.text, createdAt: now })).join('\n')
