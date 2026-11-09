/// <reference types="vite/client" />
import type { Entry } from '@boathouse/protocol'
import type { FC } from 'react'
import { entryRows as google } from './google/rows'

export type EntryRowProps = { entry: Entry & { body: Extract<Entry['body'], { kind: 'widget' }> } }

// Bespoke transcript rows by widget type, one rows.tsx per plugin. Renderer-only (pulls React): never import from visibility or anything the server reaches.
function all(): Record<string, FC<EntryRowProps>>[] {
  try { return Object.values(import.meta.glob<{ entryRows: Record<string, FC<EntryRowProps>> }>('./*/rows.tsx', { eager: true })).map((m) => m.entryRows) } catch { return [google] }
}
export const entryRows: Record<string, FC<EntryRowProps>> = Object.assign({}, ...all())
