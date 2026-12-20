import { kvGet, kvSet } from '../../db.js'
import { rawCtx } from '../../rawctx.js'
import type { PluginManifest } from '../types.js'
import path from 'node:path'
import { filesDir } from '../files/paths.js'
import { pruneEmptyJobs, pythonTools } from './tools.js'

const python: PluginManifest = {
  id: 'python',
  name: 'Python',
  icon: 'terminal',
  version: '1.0.0',
  description: 'Run Python scripts on your files in a private sandbox with no network, no computer needed',
  tools: pythonTools,
  hot: ['python_run'], // a baseline ability: always in view so the Bot reaches for it instead of saying it cannot
  outbound: [],
  suggestable: false,
  listed: true,
  defaultEnabled: true,
  coreSection: 'Code', // listed under Core in Settings; keeps its own per-Bot switch
  guide: 'python_run runs a Python script on your files (images, PDFs, spreadsheets, archives, data) in a sandbox with no network. Use it for quick file work; it needs no computer.',
  // Once: existing Bots have an explicit plugin list, so defaultEnabled never reaches them. A later per-Bot disable sticks.
  migrate: (ctx) => {
    if (!kvGet(ctx.db, 'python.pruned')) {
      for (const a of ctx.agents.list()) pruneEmptyJobs(path.join(filesDir(ctx.cfg.dataRoot, { id: a.id, shared: false }), 'runs'))
      kvSet(ctx.db, 'python.pruned', '1')
    }
    if (kvGet(ctx.db, 'python.given')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('python')) rawCtx(ctx).agents.update(a.id, { plugins: [...a.plugins, 'python'] })
    kvSet(ctx.db, 'python.given', '1')
  },
}
export default python
