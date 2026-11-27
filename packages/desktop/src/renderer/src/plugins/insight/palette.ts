import { emit } from '../../lib/bus'
import type { PaletteAction } from '../../lib/pluginActions'
import { insightApi } from './api'

/** ⌘K commands: mark the last reply, save a job, run a saved job, open the friction report. Read each time ⌘K opens. */
export async function paletteActions(): Promise<PaletteAction[]> {
  const jobs = await insightApi.jobs().catch(() => [])
  return [
    {
      id: 'insight-wrong', label: 'This was wrong: mark the last reply',
      async run(env) {
        if (!env.agentId) return env.toast('Open a chat first')
        env.toast((await insightApi.toggleMark(env.agentId)).marked ? 'Marked as wrong' : 'Mark removed')
      },
    },
    {
      id: 'insight-save-job', label: 'Save last message as a job',
      run(env) { if (env.agentId) env.select(env.agentId); env.navigate('chat'); emit('prefill', '/job save ') },
    },
    ...jobs.map((j): PaletteAction => ({
      id: `insight-run-${j.id}`, label: `Run job: ${j.name}`,
      async run(env) {
        await insightApi.runJob(j.id)
        env.select(j.botId); env.navigate('chat')
        env.toast(`Running "${j.name}" on ${j.botName}`)
      },
    })),
    {
      id: 'insight-report', label: 'Friction report: last 7 days',
      async run(env) {
        const f = await insightApi.report(7)
        env.openBeside({ type: 'file', id: f.id, title: f.name, version: f.version, kind: 'md' }, f.agentId)
      },
    },
  ]
}
