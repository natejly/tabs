import type { FC } from 'react'
import './WorkflowTab' // registers the `workflow` tab kind

/** No panels: the module exists so the Workflow run tab registers when the app starts (the Stage opens it from the Workflows page). */
export const panels: Record<string, FC<{ agentId?: string }>> = {}
