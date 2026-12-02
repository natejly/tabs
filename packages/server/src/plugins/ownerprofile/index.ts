import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { S, str, type ToolCtx, type ToolDef } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { FIELDS, profileBlock, readProfile, replaceInProfile, saveProfile } from './profile.js'

const GUIDE = `- profile_replace {field, old, new}: the Owner profile (name, location, people, preferences) is who the owner is, shared by every Bot, in a block before the memory lines. old is copied exactly from that field; "" only when the field is empty. Tasks and one-offs stay in memory_note.`
const REFUSAL = 'The owner profile can only be edited from a normal chat with the owner, before reading untrusted content.'
const FIELD = { type: 'string', enum: [...FIELDS], description: 'name, location, people, or preferences' }

/** Same bar as a shared memory write: a clean turn the owner started, in a chat that has read nothing untrusted. */
const cleanOwnerTurn = (c: ToolCtx) => !c.turn.tainted && !c.turn.chat?.size && c.turn.sources.size === 0 && c.source === 'user' && !c.isChild

const replace: ToolDef = {
  name: 'profile_replace',
  description: 'Edit one field of the owner profile in place. old is copied exactly from that field in the Owner profile block. Use an empty old only when the field is empty.',
  properties: { field: FIELD, old: S('Exact text to replace, copied from the field. Empty string only if the field is empty.'), new: S('Text that replaces old') },
  required: ['field', 'old', 'new'],
  parentOnly: true,
  summary: (i) => `Profile ${i.field}`,
  async run(i, c) {
    if (!cleanOwnerTurn(c)) return REFUSAL
    // ponytail: read-modify-write on one row; last save wins if two Bots edit at once
    const field = str(i.field, 'field')
    const next = replaceInProfile(readProfile(c.ctx.db), field, str(i.old, 'old'), str(i.new, 'new'))
    saveProfile(c.ctx.db, next)
    return `Updated ${field}.`
  },
}

const ownerprofile: PluginManifest = {
  id: 'ownerprofile',
  name: 'Owner profile',
  icon: 'user',
  version: '1.0.0',
  description: 'Who the owner is: name, location, people, preferences',
  tools: [replace],
  hot: ['profile_replace'],
  outbound: [],
  hidden: true,
  suggestable: false,
  defaultEnabled: true,
  guide: GUIDE,
  // Before OptMem (memory's context order is 0).
  contextOrder: -1,
  context: (ctx) => profileBlock(readProfile(ctx.db)),
  contextInfo: () => ({ label: 'Owner profile', group: 'memory' }),
  migrate: (ctx: Ctx) => {
    if (kvGet(ctx.db, 'ownerprofile.given')) return
    for (const a of ctx.agents.list()) if (a.kind === 'bot' && a.plugins && !a.plugins.includes('ownerprofile')) ctx.agents.update(a.id, { plugins: [...a.plugins, 'ownerprofile'] })
    kvSet(ctx.db, 'ownerprofile.given', '1')
  },
}
export default ownerprofile
