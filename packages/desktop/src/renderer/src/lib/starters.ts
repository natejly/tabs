/** Three empty-chat tasks for this Bot only. Role and enabled plugins outrank a passing mention in the instructions. */
export interface StarterBot { name: string; role?: string; instructions?: string; plugins?: string[]; skills?: string[] }

interface Bucket { plugins: string[]; words: RegExp; tasks: [string, string, string] }

const BUCKETS: Bucket[] = [
  { plugins: ['code', 'claude-code'], words: /\b(code|coding|debug|repo|refactor|programmer|engineer|software)\b/i, tasks: ['Fix a bug in this repo', 'Explain how this code works', 'Write a test for the change'] },
  { plugins: ['google'], words: /\b(email|inbox|gmail|mail)\b/i, tasks: ['Summarize unread email', 'Draft a reply I can send', 'Find a thread from this week'] },
  { plugins: [], words: /\b(calendar|schedule|meeting)\b/i, tasks: ['What is on my calendar today', 'Find a time that works', 'Draft an agenda for the next meeting'] },
  { plugins: ['files', 'docs'], words: /\b(files|documents|notes|library)\b/i, tasks: ['Find a note I wrote', 'Summarize a document', 'Turn these notes into a list'] },
  { plugins: ['web', 'retrieval'], words: /\b(research|search|web|news)\b/i, tasks: ['Look this up and summarize it', 'Compare two options for me', 'What changed about this recently'] },
  { plugins: ['computer', 'mac'], words: /\b(mac|computer|terminal|shell)\b/i, tasks: ['Check something on this Mac', 'Find a file on this computer', 'Run a command and tell me the result'] },
]

const firstLine = (s?: string) => (s ?? '').split('\n').map((l) => l.replace(/^[#>*\-\d.\s]+/, '').trim()).find(Boolean) ?? ''

function score(b: Bucket, bot: StarterBot): number {
  const plugins = new Set(bot.plugins ?? [])
  const role = `${bot.role ?? ''} ${bot.name}`
  const body = `${bot.instructions ?? ''} ${(bot.skills ?? []).join(' ')}`
  const plugin = b.plugins.filter((p) => plugins.has(p)).length * 4
  const roleHit = b.words.test(role) ? 5 : 0
  const bodyHit = !roleHit && b.words.test(body) ? 2 : 0
  return plugin + roleHit + bodyHit
}

/** Exactly three chips. A weak mention in the instructions never borrows another Bot's tasks. */
export function startersFor(bot: StarterBot): [string, string, string] {
  let best: Bucket | null = null
  let bestScore = 0
  for (const b of BUCKETS) {
    const s = score(b, bot)
    if (s >= 4 && s > bestScore) { best = b; bestScore = s }
  }
  if (best) return best.tasks
  const line = (bot.role?.trim() || firstLine(bot.instructions) || bot.name).replace(/\s+/g, ' ').trim().slice(0, 72)
  return [`Help me with ${line}`, `Draft the next step for ${line}`, `What should we do first on ${line}`]
}
