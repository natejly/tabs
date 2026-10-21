import type { PluginManifest } from '../types.js'

/**
 * Stub (V3 section G). Phase 2: add the gmail_* / calendar_* / tasks_* / google_cli tools, list the sending ones in
 * `outbound`, gmail/doc readers in `untrusted`, and make `status()` return `{state: 'ready'}` once OAuth tokens exist
 * (and `needs_connection` on invalid_grant). On disconnect call `ctx.plugins.purgeSource('google')`.
 */
const google: PluginManifest = {
  id: 'google',
  name: 'Google Workspace',
  icon: 'mail',
  version: '0.0.0',
  description: 'Gmail, Calendar, Tasks, Drive, Docs and Sheets',
  tools: [],
  hot: [],
  outbound: [],
  connection: { provider: 'google' },
  defaultEnabled: false,
  status: () => ({ state: 'needs_connection' }),
}
export default google
