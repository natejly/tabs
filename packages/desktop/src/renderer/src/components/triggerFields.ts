import type { ComponentType } from 'react'
import { gmailTriggerField } from '../plugins/google/triggerField'

/** Extra routine-trigger inputs per app event, keyed "pluginId|event". AddRoutine shows the field for the chosen event and folds its value into the trigger key with `compose(key, value)`; apps register theirs here. */
export const triggerFields: Record<string, ComponentType<{ value: string; onChange(v: string): void }> & { compose(key: string, value: string): string }> = {
  'google|gmail.new_mail': gmailTriggerField,
}
