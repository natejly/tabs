import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'

/**
 * A data root the way an older build left it: the committed better-sqlite3 12.6.2 server.db (schema v1), plus a pre-collapse settings blob
 * (removed theme id, bare/old model ids), Bots from before the composer-modes change (Act = skipPermissions + autonomy high) and a plan that
 * had grown two cards before cards were updated in place. Not a test file: shared by upgrade.test.ts and the real-server run in the QA notes.
 */
export const FIXTURE_DB = path.join(import.meta.dirname, 'fixtures', 'server-12.6.2.db')
export const OLD_SESSION = 's-old'
const step = (id: string, content: string, status: string) => ({ id, content, status })

export interface OldRoot { root: string; main: string; skipBot: string; careful: string; plainAct: string; withSkipAndCareful: string }

export function oldDataRoot(settings: Record<string, unknown> = {}): OldRoot {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-upgrade-'))
  fs.chmodSync(root, 0o700)
  fs.copyFileSync(FIXTURE_DB, path.join(root, 'server.db'))
  const db = new Database(path.join(root, 'server.db'))
  const bot = (id: string, extra: Record<string, unknown>) => db.prepare('INSERT OR REPLACE INTO agents(id,agent_id,data) VALUES(?,?,?)').run(id, id, JSON.stringify({
    id, name: id, emoji: '', color: '#8b8b8b', instructions: '', model: '', kind: 'bot', isMain: false, status: 'idle', currentSessionId: `${OLD_SESSION}-${id}`, createdAt: 1, lastActiveAt: 1, autoMode: false, ...extra }))
  db.prepare("UPDATE agents SET data=json_set(data,'$.instructions','','$.isMain',json('false'),'$.currentSessionId','s1')").run() // the stripped-down fixture Bot gets the fields every real Bot has
  bot('main', { name: 'Boathouse', isMain: true, skipPermissions: true, autonomy: 'high' }) // pre-#929 "Act" on the main chat
  bot('skipbot', { skipPermissions: true, autonomy: 'high' })
  bot('careful', { autonomy: 'careful' }) // chat level, no Skip
  bot('plainact', { autonomy: 'high' }) // high level without the old Skip flag
  bot('mixed', { skipPermissions: true, autonomy: 'careful' }) // old client flipped Skip alone on a careful chat
  db.prepare("INSERT OR REPLACE INTO settings(key,value) VALUES('settings',?)").run(JSON.stringify({
    theme: 'nord', model: 'claude-sonnet-4-5', reviewerModel: 'anthropic:claude-haiku-4-5', autonomy: 'high', ...settings }))
  // two plan cards of one plan: the first never got its later steps updated (pre-in-place updates), the second is the live one.
  const card = (id: string, seq: number, todos: unknown[]) => db.prepare('INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,?,?,?,?,?,?)')
    .run(id, 'main', `${OLD_SESSION}-main`, seq, 100 + seq, 'plan', JSON.stringify({ seq, updatedSeq: 100 + seq, entryId: id, agentId: 'main', sessionId: `${OLD_SESSION}-main`, createdAt: seq, body: { kind: 'plan', todos } }))
  card('plan-1', 10, [step('s1', 'one', 'completed'), step('s2', 'two', 'in_progress'), step('s3', 'three', 'pending')])
  card('plan-2', 11, [step('s1', 'one', 'completed'), step('s2', 'two', 'completed'), step('s3', 'three', 'in_progress')])
  db.close()
  return { root, main: 'main', skipBot: 'skipbot', careful: 'careful', plainAct: 'plainact', withSkipAndCareful: 'mixed' }
}

/** Adds `n` chat entries (alternating owner / Bot text) to the main Bot's old session: the startup-time fixture. */
export function addMessages(root: string, n: number): void {
  const db = new Database(path.join(root, 'server.db'))
  const ins = db.prepare('INSERT INTO entries(entry_id,agent_id,session_id,seq,updated_seq,kind,data) VALUES(?,?,?,?,?,?,?)')
  db.transaction(() => {
    for (let i = 0; i < n; i++) {
      const kind = i % 2 ? 'assistant_text' : 'user_message', seq = 100 + i, id = `m${i}`
      ins.run(id, 'main', `${OLD_SESSION}-main`, seq, 1000 + i, kind, JSON.stringify({ seq, updatedSeq: 1000 + i, entryId: id, agentId: 'main', sessionId: `${OLD_SESSION}-main`, createdAt: seq,
        body: { kind, text: `message ${i} ${'lorem ipsum dolor sit amet '.repeat(6)}`, ...(kind === 'user_message' ? { initiator: 'user' } : {}) } }))
    }
  })()
  db.close()
}
