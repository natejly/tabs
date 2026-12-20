import { normalizePairUrl } from '@boathouse/protocol/joinlink'
import type { Ctx } from '../../ctx.js'

export const PATH = '/api/claude-code/remote-mcp/'
const KEY = 'remoteSessionUrl'
export const remoteBase = (ctx: Ctx): string | undefined => { const v = ctx.settings.pluginSetting('boathouse-browser', KEY); return typeof v === 'string' && v.trim() ? normalizePairUrl(v) : undefined }

