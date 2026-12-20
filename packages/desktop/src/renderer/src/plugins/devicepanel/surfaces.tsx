import type { FC } from 'react'
import { DeviceLauncher } from './DeviceTab'

export const panels: Record<string, FC<{ agentId?: string }>> = { devicepanel: DeviceLauncher }
