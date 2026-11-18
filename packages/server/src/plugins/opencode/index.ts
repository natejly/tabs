import { execFileSync } from 'node:child_process'
import { CODE_ENGINES } from '@boathouse/protocol'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import { registerEngine, setDefaultEngineReader } from '../claude-code/engines.js'
import type { PluginManifest } from '../types.js'
import { NOT_INSTALLED, resolveOpenCode } from './cli.js'
import { openCodeQuery } from './query.js'
import { clearSavedApprovals, defaultEngine, openCodeStatus, setDefaultEngine } from './status.js'

/** OpenCode as a coding engine for the Claude Code app's sessions (runner, cards, approvals and the Computer tab are shared). It has no tools or app page of its own: Settings > Models reads the routes. */
registerEngine({
  id: 'opencode',
  hint: 'Boathouse asks the owner before each shell command and each file edit, so every shell call is a separate approval card. Combine related checks into ONE shell command instead of several, and prefer the read, glob and grep tools for files inside the working directory.',
  admit(ctx) {
    if (ctx.plugins.isOff('opencode')) throw new HttpError(409, 'OpenCode is off. Turn it on from the Plugins page, or change the coding engine.')
    if (!resolveOpenCode()) throw new HttpError(409, NOT_INSTALLED)
  },
  query: openCodeQuery,
  isProcess: (pid) => { try { return /opencode/.test(execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000, killSignal: 'SIGKILL' })) } catch { return false } },
})
setDefaultEngineReader(defaultEngine)

const openCode: PluginManifest = {
  id: 'opencode',
  name: 'OpenCode',
  icon: 'code',
  version: '1.0.0',
  description: 'Run coding sessions on the OpenCode CLI, with Boathouse approvals',
  tools: [],
  hot: [],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  routes: (app, ctx) => {
    app.get('/api/opencode/status', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      return c.json(await openCodeStatus(ctx, c.req.query('fresh') === '1'))
    })
    app.put('/api/opencode/default-engine', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const b = z.object({ engine: z.enum(CODE_ENGINES) }).safeParse(await c.req.json().catch(() => null))
      if (!b.success) throw new HttpError(400, 'engine must be claude-code or opencode')
      setDefaultEngine(ctx, b.data.engine)
      return c.json(await openCodeStatus(ctx))
    })
    // The owner's own saved "always allow" answers inside OpenCode: removing them is the owner's call, never ours.
    app.post('/api/opencode/clear-saved-approvals', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const cleared = await clearSavedApprovals().catch((e) => { throw new HttpError(503, e instanceof Error ? e.message : 'OpenCode could not be reached') })
      return c.json({ cleared, status: await openCodeStatus(ctx, true) })
    })
  },
}
export default openCode
