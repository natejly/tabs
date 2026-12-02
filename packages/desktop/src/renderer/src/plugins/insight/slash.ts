import type { Command } from '../../lib/commands'
import { insightApi, type InsightJob } from './api'

let jobs: InsightJob[] = []
const find = (name: string) => jobs.find((j) => j.name.toLowerCase() === name.trim().toLowerCase())

/** `/wrong` marks the last finished reply in this chat (again to undo). `/job save <name>` keeps the last message of yours; `/job <name>` runs a saved job. */
export const commands: Command[] = [
  {
    name: 'wrong', description: 'Mark the last reply as wrong (again to undo)',
    async run(_, e) { e.notify((await insightApi.toggleMark(e.agentId)).marked ? 'Marked as wrong' : 'Mark removed') },
  },
  {
    name: 'job', args: 'save <name> | <name>', description: 'Save your last message as a job, or run a saved job',
    prepare: async () => { jobs = await insightApi.jobs().catch(() => jobs) },
    complete: (typed) => (/^save\b/i.test(typed) ? [] : jobs.filter((j) => j.name.toLowerCase().includes(typed.toLowerCase())).map((j) => ({ value: j.name, label: j.botName }))),
    async run(a, e) {
      const save = /^save\s+([\s\S]+)$/i.exec(a.trim())
      if (save) { const j = await insightApi.saveJob(e.agentId, save[1]!.trim()); return e.notify(`Saved job "${j.name}"`) }
      if (!a.trim()) throw new Error('Usage: /job save <name>, or /job <name> to run one')
      jobs = await insightApi.jobs()
      const j = find(a)
      if (!j) throw new Error(`No job named "${a.trim()}". Saved: ${jobs.map((x) => x.name).join(', ') || 'none yet (use /job save <name>)'}`)
      await insightApi.runJob(j.id)
      e.notify(`Running "${j.name}" on ${j.botName}`)
    },
  },
]
