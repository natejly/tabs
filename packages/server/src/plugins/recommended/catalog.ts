import type { RecommendedHow } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { cachedStatus, planConfig } from '../claude-plan/status.js'

/**
 * The connections most worth setting up, as data: edit this list to change what Settings > Connections > Recommended offers.
 * Only items that can be connected today with the existing flows (an app's own sign-in, a Settings page, the Add MCP dialog
 * pre-filled). `keywords` float an item up when an owner's Bot mentions the domain. `done` overrides "the app is ready".
 * MCP entries are official servers: URLs and package names below are the vendors' published ones. The add dialog supports a
 * bearer token only (no MCP OAuth), so remote servers that are OAuth-only (Slack, Sentry's and Notion's hosted ones) are
 * offered as their official local packages with a token in an env variable instead, or left out.
 */
export interface Rec {
  id: string
  name: string
  benefit: string
  homepage?: string
  icon: string
  keywords?: RegExp
  how: RecommendedHow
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
  { id: 'mcp-linear', name: 'Linear', benefit: 'Find, create and update your Linear issues and projects.', homepage: 'https://linear.app', icon: 'tasks', keywords: /\b(linear|issue|ticket|sprint|backlog|project)/i, how: { kind: 'mcp', url: 'https://mcp.linear.app/mcp', note: 'Paste a Linear API key (Settings, Security and access) as the bearer token.' } },
  { id: 'mcp-atlassian', name: 'Jira (Atlassian)', benefit: 'Find, create and update Jira issues and Confluence pages.', homepage: 'https://www.atlassian.com/platform/remote-mcp-server', icon: 'tasks', keywords: /\b(jira|atlassian|confluence|issue|ticket|sprint)/i, how: { kind: 'mcp', url: 'https://mcp.atlassian.com/v1/sse', note: 'Sign in with your Atlassian account when asked.' } },
  { id: 'mcp-context7', name: 'Context7', benefit: 'Give coding Bots current documentation for libraries and frameworks.', homepage: 'https://context7.com', icon: 'library', keywords: /\b(code|coding|program|develop|library|framework|api)/i, how: { kind: 'mcp', url: 'https://mcp.context7.com/mcp' } },
  { id: 'mcp-deepwiki', name: 'DeepWiki', benefit: 'Ask questions about any public GitHub repository.', homepage: 'https://deepwiki.com', icon: 'book', keywords: /\b(code|repo|github|open source)/i, how: { kind: 'mcp', url: 'https://mcp.deepwiki.com/mcp' } },
  { id: 'mcp-notion', name: 'Notion', benefit: 'Search and edit your Notion pages and databases.', homepage: 'https://notion.so', icon: 'file', keywords: /\b(notion|notes|wiki|docs|knowledge)/i, how: { kind: 'local', command: 'npx', args: ['-y', '@notionhq/notion-mcp-server'], envNames: ['NOTION_TOKEN'], note: 'Create an integration at notion.so/profile/integrations, share your pages with it, then paste its token as NOTION_TOKEN.' } },
  { id: 'mcp-sentry', name: 'Sentry', benefit: 'Look into errors and crashes in your apps.', homepage: 'https://sentry.io', icon: 'activity', keywords: /\b(sentry|error|crash|bug|monitor|deploy)/i, how: { kind: 'local', command: 'npx', args: ['-y', '@sentry/mcp-server@latest'], envNames: ['SENTRY_ACCESS_TOKEN'], note: 'Paste a Sentry user auth token as SENTRY_ACCESS_TOKEN.' } },
]
