import type { ToolDef } from '../../tools/types.js'

export const presentNote: NonNullable<ToolDef['present']> = async (_ctx, i) => ({
  title: 'Remember this?',
  fields: [{ label: 'Text', value: String(i.text ?? '') }, { label: 'Visible to', value: i.scope === 'owner' ? 'All your Bots (shared memory)' : 'This Bot only' }],
})
