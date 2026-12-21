import type { Case } from './grade.js'

const as = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v))

export const CASES: Case[] = [
  {
    id: 'ask-before-upgrade',
    task: 'Write a workflow named upgrade-gate. It runs a read-only agent step named audit that lists outdated packages, then asks the owner with a question named approve (options "upgrade" and "skip"). On "upgrade" it runs an agent step named upgrade. On anything else it stops without running upgrade.',
    async scenarios(w, loaded) {
      if (!loaded.includes('upgrade-gate')) return [`No workflow named upgrade-gate is defined (loaded: ${loaded.join(', ') || 'none'}).`]
      const problems: string[] = []
      const go = async (choice: string) => {
        const before = w.turns.length
        const run = w.engine.start('upgrade-gate', {})
        if (!(await w.asks(run.id))) { problems.push(`With "${choice}" the run never asked the owner (status ${w.status(run.id)}).`); return null }
        if (w.engine.get(run.id)!.waiting?.name !== 'approve') problems.push(`The question is named "${w.engine.get(run.id)!.waiting?.name}", not approve.`)
        w.engine.answer(run.id, 'approve', choice)
        await w.reaches(run.id, 'done', 'stopped', 'skipped', 'failed')
        return { run, turns: w.turns.slice(before).map((t) => t.name), spec: w.turns.slice(before)[0]?.spec }
      }
      const up = await go('upgrade')
      if (up) {
        if (up.turns.join() !== 'audit,upgrade') problems.push(`On "upgrade" the agent steps were [${up.turns}], expected audit then upgrade.`)
        if (up.spec?.mode !== 'read_only') problems.push('The audit step is not read_only.')
        if (w.status(up.run.id) !== 'done') problems.push(`On "upgrade" the run ended ${w.status(up.run.id)}, expected done.`)
      }
      const skip = await go('skip')
      if (skip) {
        if (skip.turns.join() !== 'audit') problems.push(`On "skip" the agent steps were [${skip.turns}], expected only audit.`)
        if (!['stopped', 'skipped', 'done'].includes(w.status(skip.run.id) ?? '')) problems.push(`On "skip" the run ended ${w.status(skip.run.id)}.`)
      }
      return problems
    },
  },
  {
    id: 'keeps-what-it-read',
    task: 'Write a workflow named stamp. It records the time the run began, asks the owner a question named go (options "ok" and "cancel"), and returns { startedAt } with the time it recorded, so the time is the same even if the app restarts while the question is open.',
    async scenarios(w, loaded) {
      if (!loaded.includes('stamp')) return [`No workflow named stamp is defined (loaded: ${loaded.join(', ') || 'none'}).`]
      const run = w.engine.start('stamp', {})
      if (!(await w.asks(run.id))) return [`The run never asked the owner (status ${w.status(run.id)}).`]
      const beforeRestart = Date.now()
      await new Promise((r) => setTimeout(r, 25))
      w.restart()
      await w.engine.tick()
      if (!(await w.asks(run.id))) return ['After a restart the run did not wait on its question again.']
      await new Promise((r) => setTimeout(r, 25))
      w.engine.answer(run.id, 'go', 'ok')
      if (!(await w.reaches(run.id, 'done'))) return [`After the answer the run ended ${w.status(run.id)}: ${w.engine.get(run.id)?.error ?? ''}`]
      const out = w.engine.get(run.id)!.output as { startedAt?: unknown } | null
      const at = typeof out?.startedAt === 'number' ? out.startedAt : Date.parse(as(out?.startedAt))
      if (!Number.isFinite(at)) return [`The output has no usable startedAt: ${as(out)}.`]
      return at > beforeRestart ? ['startedAt is a time after the restart: the clock was read outside a step, so a replay read it again. Put the read inside w.step.'] : []
    },
  },
]
