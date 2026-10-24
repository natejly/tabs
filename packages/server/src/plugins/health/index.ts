import { log } from '../../log.js';
import type { PluginManifest } from '../types.js'
import { collectHealth, probeBins, publishHealth } from './check.js'

const DAY = 24 * 60 * 60 * 1000

const health: PluginManifest = {
  id: 'health',
  name: 'Health',
  icon: 'activity',
  version: '1.0.0',
  description: 'Daily check of connections',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  start: (ctx) => {
    if (process.env.NODE_TEST_CONTEXT || process.argv.some((a) => a.includes('--test'))) return () => {}
    const run = () => { try { publishHealth(ctx, collectHealth(ctx, probeBins())) } catch (e) { log.error('health', '[health]', { extra: e instanceof Error ? e.message : e }) } }
    const first = setTimeout(run, 15_000)
    const daily = setInterval(run, DAY)
    first.unref()
    daily.unref()
    return () => { clearTimeout(first); clearInterval(daily) }
  },
}
export default health
