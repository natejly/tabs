import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FakeClaude, makeCtx, waitFor } from '../../../testutil.js'
import { Engine, type AgentSpec, type Host } from '../engine.js'
import { Loader } from '../loader.js'

// Grades a workflow file the way the server uses it: loaded by the real Loader, registered in the real Engine on a throwaway
// database, and driven with a stand-in for Bots. Nothing is judged by reading the code. A problem list that is empty passes.

/** One server holding the file's workflows. `restart` is a new engine on the same database, as after the app restarted. */
export interface World {
  engine: Engine
  /** Every agent turn the workflows asked for: `name` and the spec. */
  turns: { name: string; spec: AgentSpec }[]
  asked: string[]
  restart(): Engine
  status(id: string): string | undefined
  reaches(id: string, ...s: string[]): Promise<boolean>
  asks(id: string): Promise<boolean>
}
export interface Case {
  id: string
  /** The task as a person would give it to the model that has read the skill. */
  task: string
  /** Drives the world; returns what went wrong. */
  scenarios(w: World, loaded: string[]): Promise<string[]>
}

export async function grade(source: string, c: Case, answers: Record<string, string> = {}): Promise<string[]> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-eval-'))
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    fs.writeFileSync(path.join(dir, 'answer.ts'), source)
    const loader = new Loader(dir)
    await loader.scan()
    if (loader.errors().length) return loader.errors().map((e) => `The file does not load${e.line ? ` (line ${e.line})` : ''}: ${e.message}`)
    const turns: World['turns'] = [], asked: string[] = []
    const host: Host = {
      async runAgent(_r, name, spec) { turns.push({ name, spec }); return { summary: answers[name] ?? `did ${name}`, files: [], values: {} } },
      ask(_r, name) { asked.push(name); return `card-${name}` },
      closeAsk() {},
      halt() {},
    }
    const make = () => new Engine(ctx, host, loader, () => true)
    const world: World = {
      engine: make(), turns, asked,
      restart() { world.engine = make(); return world.engine },
      status: (id) => world.engine.get(id)?.status,
      reaches: (id, ...s) => waitFor(() => s.includes(world.engine.get(id)?.status ?? ''), 3000).then(() => true, () => false),
      asks: (id) => waitFor(() => world.engine.get(id)?.waiting?.kind === 'ask', 3000).then(() => true, () => false),
    }
    return await c.scenarios(world, loader.definitions(() => 0).map((d) => d.name))
  } catch (e) { return [`The grader stopped: ${e instanceof Error ? e.message : String(e)}`] } finally { cleanup(); fs.rmSync(dir, { recursive: true, force: true }) }
}
