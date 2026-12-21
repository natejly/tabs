import type { Ctx } from '../../ctx.js'
import { servers } from './servers.js'

/**
 * The one read other plugins may have of the MCP server store: the URLs of the stored remote servers.
 * It returns plain strings: no record, no id, no token, no stdio config, and no writer. Plugins outside
 * plugins/mcp import this module and never mcp/servers.js (stdio.test.ts keeps that list closed).
 */
export const remoteUrls = (ctx: Ctx): string[] => servers(ctx).list().filter((s) => !s.stdio).map((s) => s.url)
