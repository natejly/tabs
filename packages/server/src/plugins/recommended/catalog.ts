import type { RecommendedHow } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { cachedStatus, planConfig } from '../claude-plan/status.js'

/**
 * The connections most worth setting up, as data: edit this list to change what Settings > Connections > Recommended offers.
 * Only items that can be connected today with the existing flows (an app's own sign-in, a Settings page, the Add MCP dialog
 * pre-filled). `keywords` float an item up when an owner's Bot mentions the domain. `done` overrides "the app is ready".
 * Remote servers that sign in with OAuth are offered from `plugins/integrations/catalog.json`; this list keeps the apps, Settings
 * pages, token servers (GitHub) and the no-sign-in servers still offered here (Context7, DeepWiki: catalog data, opened on
 * Settings > Integrations).
 */
export interface Rec {
  id: string
  name: string
  benefit: string
  homepage?: string
  icon: string
  keywords?: RegExp
  how: RecommendedHow
  /** A catalog entry (plugins/integrations) this row opens on Settings > Integrations: connected once a server tagged with this id is stored. */
  integration?: string
  /** The server address of that entry, so an older hand-added record at it still counts as connected. */
  url?: string
  /** Built-in only: true once the owner has it set up (default: the app's status is ready). */
  done?(ctx: Ctx): boolean
}

export const CATALOG: Rec[] = [
  { id: 'google', name: 'Gmail and Calendar', benefit: 'Let your Bots read and draft email and manage your calendar.', homepage: 'https://mail.google.com', icon: 'mail', keywords: /\b(e-?mail|inbox|gmail|calendar|schedul|meeting|invite|agenda)/i, how: { kind: 'app', pluginId: 'google' } },
  { id: 'claude-plan', name: 'Claude plan', benefit: 'Use your Claude subscription for chats instead of paying per message.', homepage: 'https://claude.ai', icon: 'key', how: { kind: 'navigate', target: 'settings:models', label: 'Sign in' }, done: (ctx) => planConfig(ctx).enabled && cachedStatus(ctx)?.state === 'signed_in' },
  { id: 'chatgpt', name: 'ChatGPT plan', benefit: 'Use your ChatGPT subscription for text models.', homepage: 'https://chatgpt.com', icon: 'key', how: { kind: 'navigate', target: 'settings:models', label: 'Sign in' } },
  { id: 'imessage', name: 'Messages', benefit: 'Let your Bots read and send texts from your Mac, with your approval.', homepage: 'https://apple.com', icon: 'message', keywords: /\b(text|imessage|sms|message)/i, how: { kind: 'app', pluginId: 'imessage' } },
  { id: 'vault', name: 'Logins', benefit: 'Let Bots sign in to sites without ever seeing your passwords.', icon: 'lock', keywords: /\b(browse|website|shop|buy|order|book|form|sign ?in|log ?in)/i, how: { kind: 'navigate', target: 'settings:safety', label: 'Add a login' }, done: (ctx) => ctx.store('vault_secrets').list().length > 0 },
  { id: 'mcp-github', name: 'GitHub', benefit: 'Read issues and pull requests, review code and open issues.', homepage: 'https://github.com', icon: 'code', keywords: /\b(code|repo|git|github|pr|pull request|bug|issue)/i, how: { kind: 'mcp', url: 'https://api.githubcopilot.com/mcp/', note: 'Paste a GitHub personal access token as the bearer token.' } },
  { id: 'mcp-context7', name: 'Context7', benefit: 'Give coding Bots current documentation for libraries and frameworks.', homepage: 'https://context7.com', icon: 'library', keywords: /\b(code|coding|program|develop|library|framework|api)/i, integration: 'context7', url: 'https://mcp.context7.com/mcp', how: { kind: 'navigate', target: 'settings:integrations/context7', label: 'Connect' } },
  { id: 'mcp-deepwiki', name: 'DeepWiki', benefit: 'Ask questions about any public GitHub repository.', homepage: 'https://deepwiki.com', icon: 'book', keywords: /\b(code|repo|github|open source)/i, integration: 'deepwiki', url: 'https://mcp.deepwiki.com/mcp', how: { kind: 'navigate', target: 'settings:integrations/deepwiki', label: 'Connect' } },
]
