import type { SettingsBlock } from '../../pages/common'
import { ToolsPage } from './ToolsPage'

// Settings > Tools: the MCP servers coding sessions may use. The page sits in T3's Tools position (nav.ts).
export const settingsPages: Record<string, SettingsBlock> = {
  tools: { page: 'tools', Page: () => <ToolsPage /> },
}
