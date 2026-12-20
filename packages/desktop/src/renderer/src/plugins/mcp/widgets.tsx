import type { Renderers } from '../../widgets/WidgetFrame'
import { McpAppCard } from './McpAppCard'
import { McpElicitCard } from './ElicitCard'

export const renderers: Renderers = { 'mcp.app': McpAppCard, 'mcp.elicit': McpElicitCard }
