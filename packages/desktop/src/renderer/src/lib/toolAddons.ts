import type { EntryBody } from '@boathouse/protocol'
import type { ComponentType } from 'react'

export type ToolAddonProps = { tool: Extract<EntryBody, { kind: 'tool_call' }>; agentId?: string }
const addons = new Map<string, ComponentType<ToolAddonProps>>()
/** A plugin's extra under one tool's chat row (a live preview, say). Core renders it; it knows nothing of the feature. */
export const registerToolAddon = (toolName: string, c: ComponentType<ToolAddonProps>): void => void addons.set(toolName, c)
export const toolAddonOf = (toolName: string): ComponentType<ToolAddonProps> | undefined => addons.get(toolName)
