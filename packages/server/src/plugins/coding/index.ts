import type { PluginManifest } from '../types.js'
import { grantCoding } from './skill.js'

const coding: PluginManifest = {
  id: 'coding',
  capabilities: ['gate'],
  name: 'Coding',
  icon: 'code',
  version: '1.0.0',
  description: 'Headless coding runs in git worktrees',
  tools: [],
  hot: [],
  outbound: [],
  defaultEnabled: false,
  hidden: true,
  suggestable: false,
  migrate: grantCoding,
  booted: grantCoding,
}
export default coding
