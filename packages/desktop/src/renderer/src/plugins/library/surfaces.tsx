import type { FC } from 'react'
import { UploadTray } from './UploadTray'

export const panels: Record<string, FC> = { uploads: UploadTray }
