/** The only built-ins whose tools may define `skipApproval` (it waives the owner's card). Packages and MCP servers are built without it; anything else fails at boot. */
export const SKIP_APPROVAL_PLUGINS = new Set(['chromectl', 'boathouse-browser', 'imessage'])
