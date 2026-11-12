// Prints the legacy coding-worktree report as text. Read-only: opens the database read-only and only runs git reads.
// Usage (point it at a COPY of the data folder): BOATHOUSE_DATA_ROOT=/tmp/copy pnpm exec tsx scripts/claude-code-worktrees.ts
import path from 'node:path'
import Database from 'better-sqlite3'
import type { CodeSession } from '@boathouse/protocol'
import { buildReport, reportText } from '../src/plugins/claude-code/report.js'

const root = process.env.BOATHOUSE_DATA_ROOT
if (!root) throw new Error('set BOATHOUSE_DATA_ROOT to a copy of the data folder')
const db = new Database(path.join(root, 'server.db'), { readonly: true, fileMustExist: true })
const rows = (t: string): unknown[] => (db.prepare(`SELECT data FROM ${t}`).all() as { data: string }[]).map((r) => JSON.parse(r.data))
const repos = new Map(((rows('claude_code_config') as { repos?: { id: string; label: string; base: string }[] }[])[0]?.repos ?? []).map((r) => [r.id, r]))
console.log(reportText(await buildReport(rows('claude_code_sessions') as CodeSession[], (id) => ({ label: repos.get(id)?.label ?? id, base: repos.get(id)?.base }), Date.now())))
db.close()
