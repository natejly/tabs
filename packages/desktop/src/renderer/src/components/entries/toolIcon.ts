import type { IconName } from '../icons'
import { pluginToolIcons } from '../../plugins/registry'

/** Plugin-declared icons first (registry), then name rules. */
export const toolIcon = (name: string): IconName =>
  (pluginToolIcons[name] as IconName | undefined)
  ?? (/shell$/.test(name) ? 'terminal'
  : /_(read_file|write_file|list_directory)$/.test(name) || name === 'write_document' ? 'file'
  : name.startsWith('web_') ? 'globe'
  : name === 'computer' ? 'terminal'
  : name === 'conversation_search' ? 'brain' // core tool, no plugin owner
  : 'tool')
