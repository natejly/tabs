import type { SettingsBlock } from '../../pages/common'
import { SessionToolsBlock, ToolsPage } from './ToolsPage'

// Settings > Connections, "Tools for coding sessions": the MCP servers coding sessions may use.
export const settingsPages: Record<string, SettingsBlock> = {
  tools: { page: 'connections', Page: () => <ToolsPage /> },
  'session-tools': { page: 'connections', order: 90, Page: () => <SessionToolsBlock /> },
}
