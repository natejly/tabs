import { DEFAULT_BUDGET, DEFAULT_VOICE_SETTINGS, featureOf, type InboxItem, type InboxList, type SseChannelMap, type AttachmentRef, AuditEvent, BotFile, ImsgMsg, ImsgPerson, ImsgRecipient, ImsgThread, DesktopApi, UsageResponse, UsageRow, VoiceSettings } from '@boathouse/protocol'
import type { ImsgPermissions } from './imessage'

/** Dev-only sample data, active when the URL hash is `#mock` (for screenshotting populated layouts). */
export const isMock = () => /^#mock(-|$)/.test(window.location.hash)

export function mockAudit(ids: string[]): AuditEvent[] {
  const now = Date.now()
  const a = ids[0], b = ids[1] ?? ids[0]
  const ev = (i: number, kind: string, agentId: string | undefined, data: Record<string, unknown>): AuditEvent => ({ id: `mock-${i}`, ts: now - i * 7 * 60_000, kind, agentId, data })
  return [
    ev(1, 'tool_call', a, { tool: 'bash', input: { command: 'git status' }, status: 'ok', authorizedBy: 'standing' }),
    ev(2, 'approval_decided', b, { surface: 'bash', status: 'allowed', decidedBy: 'you' }),
    ev(3, 'settings_change', undefined, { changes: { model: 'x', effort: 'high' } }),
    ev(4, 'heartbeat', a, { result: 'no_reply' }),
    ev(5, 'budget_refusal', b, { message: 'Daily spend limit reached' }),
    ev(6, 'kill_switch', undefined, { action: 'resume' }),
    ev(7, 'bridge_request', a, { type: 'fs.read', path: '/home/me/notes.md' }),
    ev(9, 'approval_requested', a, { surface: 'writes', status: 'pending', presentation: { title: 'Archive 3 emails', items: [{ icon: 'mail', primary: 'Your invoice for September', secondary: 'billing@acme.example' }] } }),
    ev(8, 'routine_run', b, { name: 'Morning digest' }),
  ]
}

export function mockUsage(ids: string[]): UsageResponse {
  const a = ids[0], b = ids[1] ?? ids[0]
  const rows: UsageRow[] = []
  for (let d = 0; d < 7; d++) {
    const day = new Date(Date.now() - d * 864e5).toISOString().slice(0, 10)
    for (const [i, id] of [a, b].entries()) {
      rows.push({ day, agentId: id, source: i ? 'routine' : 'user', model: 'claude-sonnet-5-5', inputTokens: 40_000 + d * 5000, outputTokens: 9000, cacheReadTokens: 120_000, cacheWriteTokens: 8000, usd: 0.4 + ((d * 7 + i * 3) % 5) * 0.35 })
    }
  }
  const today = rows.filter((r) => r.day === rows[0].day)
  const perFeature: UsageResponse['today']['perFeature'] = {}
  for (const r of today) { const f = featureOf(r.source); perFeature[f] = (perFeature[f] ?? 0) + r.usd }
  return { rows, today: { total: today.reduce((s, r) => s + r.usd, 0), perBot: Object.fromEntries(today.map((r) => [r.agentId, r.usd])), perProvider: { anthropic: today.reduce((s, r) => s + r.usd, 0) }, perFeature }, budget: { ...DEFAULT_BUDGET } }
}

// ---- viewer fixtures (#mock): every viewer opens without a server, for screenshots and the CSP/console smoke check ----

export const MOCK_MD = `# Mock reply

Inline math $E = mc^2$ and a price of $5 and $6 stay prose.

$$\\int_0^1 x^2\\,dx = \\tfrac{1}{3}$$

\`\`\`mermaid
graph TD
  A[Drop a file] --> B{Supported?}
  B -- yes --> C[Extract text]
  B -- no --> D[Clear error]
  C --> E[Bot can read it]
\`\`\`

\`\`\`mermaid
graph TD
  oops [
\`\`\`
`

/** Two-page PDF built in memory (valid xref, Helvetica text, a rule). */
export function mockPdf(): ArrayBuffer {
  const page = (t: string) => `BT /F1 24 Tf 72 700 Td (${t}) Tj ET\n72 680 468 2 re f\nBT /F1 12 Tf 72 650 Td (Generated for the viewer smoke test.) Tj ET`
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  for (const [i, t] of ['Quarterly contract, page one', 'Terms and signatures, page two'].entries()) {
    const body = page(t)
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + i * 2} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`, `<< /Length ${body.length} >>\nstream\n${body}\nendstream`)
  }
  let s = '%PDF-1.4\n'
  const offs = objs.map((o, i) => { const at = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return at })
  const x = s.length
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`
  return new TextEncoder().encode(s).buffer as ArrayBuffer
}
const MOCK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4a56d6"/><stop offset="1" stop-color="#4cc38a"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="320" cy="180" r="90" fill="#fff" fill-opacity=".85"/></svg>'

export const mockFiles: Record<string, BotFile & { size: number }> = {
  'mock-pdf': { id: 'mock-pdf', agentId: 'mock', name: 'contract.pdf', kind: 'pdf', version: 1, text: '--- page 1 ---\n\nQuarterly contract, page one\n\n--- page 2 ---\n\nTerms and signatures, page two', mediaType: 'application/pdf', blobId: 'mock', size: 2048, pages: 2, createdAt: 0, updatedAt: 0 },
  'mock-xlsx': { id: 'mock-xlsx', agentId: 'mock', name: 'sales.xlsx', kind: 'xlsx', version: 1, text: '', mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', blobId: 'mock', size: 40_000, sheets: ['Sales', 'Targets', 'Notes'], createdAt: 0, updatedAt: 0 },
  'mock-image': { id: 'mock-image', agentId: 'mock', name: 'diagram.svg.png', kind: 'image', version: 1, text: '', mediaType: 'image/svg+xml', blobId: 'mock', size: 900, createdAt: 0, updatedAt: 0 },
  'mock-docx': { id: 'mock-docx', agentId: 'mock', name: 'memo.docx', kind: 'docx', version: 1, text: 'Quarterly memo\n\nRevenue grew steadily.\n\nRegion\tSales\nNorth\t42', mediaType: 'docx', blobId: 'mock', size: 9000, createdAt: 0, updatedAt: 0 },
  'mock-md': { id: 'mock-md', agentId: 'mock', name: 'reply.md', kind: 'md', version: 1, text: MOCK_MD, size: MOCK_MD.length, createdAt: 0, updatedAt: 0 },
}
export const mockBytes = (path: string): ArrayBuffer => (path.includes('mock-pdf') ? mockPdf() : (new TextEncoder().encode(MOCK_SVG).buffer as ArrayBuffer))
export function mockGrid(sheet?: string): { sheets: string[]; rows: string[][]; truncated?: boolean } {
  const sheets = ['Sales', 'Targets', 'Notes']
  if (sheet === 'Targets') return { sheets, rows: [['Region', 'Target'], ['North', '1,200,000'], ['South', '900,000']] }
  if (sheet === 'Notes') return { sheets, rows: [['Note'], ['Values only: formulas and charts are not shown']] }
  const regions = ['North', 'South', 'East', 'West']
  return { sheets, truncated: true, rows: [['Order', 'Region', 'Units', 'Revenue'], ...Array.from({ length: 50_000 }, (_, i) => [`SO-${10000 + i}`, regions[i % 4]!, String((i * 7) % 90 + 1), (((i * 37) % 9000) / 10 + 12).toFixed(2)])] }
}
export const mockAttachment = (id: string): AttachmentRef & { text: string; mediaType: string; blobId?: string; sheets?: string[] } => ({ id, name: 'contract.pdf', kind: 'pdf', size: 2048, pages: 2, text: mockFiles['mock-pdf']!.text, mediaType: 'application/pdf', blobId: 'mock' })
/** Fake upload with progress, so the composer chips can be shot without touching a server. */
export async function mockUpload(file: File, onProgress?: (f: number) => void): Promise<AttachmentRef> {
  for (const f of [0.3, 0.7, 1]) { onProgress?.(f); await new Promise((r) => setTimeout(r, 250)) }
  return { id: `mock-${file.name}`, name: file.name, kind: 'pdf', size: file.size, pages: 2 }
}

// ---- Bot identity fixtures (#botid): ten Bots with varied looks, roles and badges; Mailer and Scout share a color ----
import type { Agent, AgentStatus, BadgeId, BladePattern } from '@boathouse/protocol'
import { BLADE_COLORS as C } from '@boathouse/protocol'
const bot = (id: string, name: string, role: string, color: string, blade: BladePattern, extra: Partial<Agent> = {}, status: AgentStatus = 'idle'): Agent => ({
  id, name, role, roleBy: 'auto', color, blade, emoji: '', instructions: '', model: '', kind: 'bot', isMain: false, status, currentSessionId: id, createdAt: 0, ...extra,
})
export const mockBots = (): Agent[] => [
  bot('b-main', 'Boathouse', 'Your main Bot', C.sky, 'solid', { isMain: true }),
  bot('b-mailer', 'Mailer', 'Mail & calendar', C.teal, 'solid', { badge: 'mail' as BadgeId }),
  bot('b-scout', 'Scout', 'Web research', C.teal, 'chevron', { badge: 'research' as BadgeId }, 'working'),
  bot('b-ledger', 'Ledger', 'Invoices & budgets', C.butter, 'hoops', { badge: 'money' as BadgeId }),
  bot('b-ship', 'Shipwright', 'Code helper', C.lilac, 'stripes', { badge: 'code' as BadgeId }, 'thinking'),
  bot('b-notes', 'Minutes', 'Meeting notes', C.coral, 'spots', { badge: 'meetings' as BadgeId }),
  bot('b-files', 'Filer', 'Tidies my documents', C.sage, 'quarters', { badge: 'files' as BadgeId }),
  bot('b-text', 'Chatter', 'Texts & iMessage', C.rose, 'diagonal', { badge: 'imessage' as BadgeId }, 'waiting'),
  bot('b-mac', 'Handy', 'Runs things on my Mac', C.tangerine, 'cross', { badge: 'computer' as BadgeId }),
  bot('b-plan', 'Planner', 'Trips & schedules', C.sky, 'checks', { badge: 'calendar' as BadgeId }),
]
// ---- iMessage fixtures (#mock-imessage-*): widgets and the Messages detail without a server or a Mac ----

export const mockImsgOk = () => window.location.hash.includes('-ok')
export const mockImsgPermissions = (): ImsgPermissions => ({ available: true, status: { fullDiskAccess: mockImsgOk(), automation: mockImsgOk() ? true : 'unknown', contacts: mockImsgOk(), hostApp: 'Boathouse' } })
export const mockImsgRecipients: ImsgRecipient[] = [
  { id: 'r1', handle: '+15550100', label: 'Sam Rivera', withoutAsking: false, addedAt: 0 },
  { id: 'r2', handle: 'ann@example.com', label: 'Ann Lee', withoutAsking: true, addedAt: 0 },
]
export const mockImsgPeople: ImsgPerson[] = [{ name: 'Sam Rivera', handles: ['+15550100'] }, { name: 'Ann Lee', handles: ['ann@example.com', '+15550111'] }, { name: 'Jo Park', handles: ['+15550122'] }]
const t0 = Date.now()
export const mockImsgThreads: ImsgThread[] = [
  { id: 'c1', title: 'Sam Rivera', handles: ['+15550100'], isGroup: false, lastAt: t0 - 4 * 60_000, unread: 2, last: 'Running 10 min late, start without me' },
  { id: 'c2', title: 'Rowing crew', handles: ['a', 'b', 'c'], isGroup: true, lastAt: t0 - 3 * 3_600_000, unread: 0, last: 'Ann: 5:30 at the boathouse' },
  { id: 'c3', title: 'Jo Park', handles: ['+15550122'], isGroup: false, lastAt: t0 - 30 * 3_600_000, unread: 0, last: 'Thanks! 😀' },
]
export const mockImsgMessages: ImsgMsg[] = [
  { id: 1, thread: 'c1', fromMe: false, sender: 'Sam Rivera', at: t0 - 26 * 3_600_000, text: 'Are we still on for Thursday?', attachments: 0 },
  { id: 2, thread: 'c1', fromMe: true, sender: 'Me', at: t0 - 25 * 3_600_000, text: 'Yes, see you then.', attachments: 0 },
  { id: 3, thread: 'c1', fromMe: false, sender: 'Sam Rivera', at: t0 - 3 * 3_600_000, text: 'Look at this', attachments: 1 },
  { id: 4, thread: 'c1', fromMe: true, sender: 'Me', at: t0 - 2 * 3_600_000, text: 'Nice. Dinner after?', attachments: 0 },
  { id: 5, thread: 'c1', fromMe: false, sender: 'Sam Rivera', at: t0 - 5 * 60_000, text: 'Running 10 min late, start without me', attachments: 0 },
  { id: 6, thread: 'c1', fromMe: true, sender: 'Me', at: t0 - 4 * 60_000, text: 'No problem', attachments: 0 },
]
/** Stand-in for window.desktop.voice when running in a plain browser (#mock / vite dev). */
export const mockVoice: DesktopApi['voice'] = (() => {
  let s: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS }
  return {
    getSettings: async () => s,
    setSettings: async (patch) => { s = { ...s, ...patch }; return { ok: true, settings: s } },
    micStatus: async () => 'granted',
    askMic: async () => true,
    openMicSettings: async () => {},
    say: async () => {},
    stopSaying: async () => {},
    listVoices: async () => [{ name: 'Samantha', lang: 'en_US' }, { name: 'Daniel', lang: 'en_GB' }],
    quickEntry: { hide: async () => {}, openMain: async () => {}, resize: async () => {} },
  }
})()

// ---- inbox fixtures (#mock): local list + mutations, no server ----

let inboxItems: InboxItem[] | null = null
let inboxSink: ((m: SseChannelMap['inbox']) => void) | null = null
/** The app context registers here so mock mutations reach the list the way SSE would. */
export const mockInboxSink = (f: typeof inboxSink): void => { inboxSink = f }

export function mockInboxList(ids: string[]): InboxList {
  const now = Date.now()
  const at = (i: number) => ids[i % Math.max(1, ids.length)] ?? 'mock'
  const mk = (n: number, mins: number, a: number, o: Partial<InboxItem> & Pick<InboxItem, 'kind' | 'title' | 'summary'>): InboxItem => ({
    id: `mock-${n}`, pluginId: 'mock', agentId: at(a), createdAt: now - mins * 60_000, actionable: ['approval', 'question', 'held'].includes(o.kind),
    href: `chat/${at(a)}?entry=mock-entry-${n}`, read: false, archived: false, ...o,
  })
  inboxItems ??= [
    mk(1, 2, 0, { kind: 'approval', crewId: 'Research crew', title: 'Read ~/Documents/notes.md', summary: 'Wants to read a file outside its folder (low risk).', actions: [{ id: 'approve', label: 'Approve', style: 'primary' }, { id: 'deny', label: 'Deny' }] }),
    mk(2, 6, 1, { kind: 'approval', crewId: 'Launch crew', title: 'Run a shell command on your Mac', summary: 'rm -rf build && pnpm install' }),
    mk(3, 11, 2, { kind: 'approval', title: 'Use "Bank login" from the vault', summary: 'Needs Touch ID to sign in to mybank.example.' }),
    mk(4, 15, 0, { kind: 'question', crewId: 'Research crew', title: 'Which format for the report?', summary: 'Pick one and I will carry on.', actions: [{ id: 'choose', label: 'Slides', input: { value: 'slides' } }, { id: 'choose', label: 'Document', input: { value: 'doc' } }, { id: 'choose', label: 'Spreadsheet', input: { value: 'sheet' } }] }),
    mk(5, 22, 1, { kind: 'question', crewId: 'Launch crew', title: 'Archive the old draft?', summary: 'The draft is two weeks old and replaced by v3.', actions: [{ id: 'yes', label: 'Yes, archive', style: 'primary' }, { id: 'no', label: 'No' }] }),
    mk(6, 4, 2, { kind: 'held', title: 'Email to Dana is held', summary: 'Sending "Contract follow-up" to dana@example.com in 2 minutes.', actions: [{ id: 'cancel', label: 'Cancel send', style: 'danger' }] }),
    mk(7, 38, 0, { kind: 'result', crewId: 'Research crew', title: 'Morning digest', summary: '12 new items across your feeds, 3 worth a look.' }),
    mk(8, 190, 1, { kind: 'result', crewId: 'Launch crew', title: 'Weekly backup check', summary: 'All 4 backups finished without errors.', read: true }),
    mk(9, 55, 2, { kind: 'file', title: 'quarterly-summary.pdf', summary: 'Delivered to your Library.' }),
    mk(10, 300, 0, { kind: 'info', title: 'Calendar synced', summary: 'Added 3 events from the shared team calendar.', read: true }),
  ]
  return { items: inboxItems, unread: inboxItems.filter((i) => !i.read && !i.archived).length }
}

/** Patch one item (or every item when `id` is null); a null patch removes the row. */
export function mockInboxPatch(id: string | null, patch: Partial<InboxItem> | null): void {
  if (!inboxItems) return
  for (const i of [...inboxItems]) {
    if (id && i.id !== id) continue
    if (!patch) inboxItems = inboxItems.filter((x) => x.id !== i.id)
    else Object.assign(i, patch)
    inboxSink?.(patch ? { type: 'upsert', item: { ...i } } : { type: 'remove', id: i.id })
  }
}
