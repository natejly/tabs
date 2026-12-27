import type { ComponentType } from 'react'
import { gmailTriggerField } from '../plugins/google/triggerField'
import { ciTriggerField, repoTriggerField } from '../plugins/watches/triggerField'

/** Extra routine-trigger inputs per app event, keyed "pluginId|event". AddRoutine shows the field for the chosen event and folds its value into the trigger key with `compose(key, value)`; `missing` says what Save still waits for. Apps register theirs here. */
export const triggerFields: Record<string, ComponentType<{ value: string; onChange(v: string): void }> & { compose(key: string, value: string): string; missing?(value: string): string | null }> = {
  'google|gmail.new_mail': gmailTriggerField,
  'google|calendar.starts_soon': gmailTriggerField,
  'watches|github.pull_request': repoTriggerField,
  'watches|github.issue': repoTriggerField,
  'watches|github.ci': ciTriggerField,
}
