import type { ToolDef } from '../../tools/types.js'

export const presentNote: NonNullable<ToolDef['present']> = async (_ctx, i) => ({
  title: 'Remember this?',
  fields: [{ label: 'Text', value: String(i.text ?? '') }, { label: 'Visible to', value: i.shared === true ? 'All your Bots (shared memory)' : 'This Bot only' }],
})

export const presentForget: NonNullable<ToolDef['present']> = async (_ctx, i) => ({
  title: 'Forget a memory summary?',
  summary: `Drops summary #${String(i.range ?? '')}; the raw memories are kept.`,
})
