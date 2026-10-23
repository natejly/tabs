/** Shell and owner-Mac terminal tools. A subagent gets these only when the orchestrator grants `terminal` or names them. */
export const TERMINAL_TOOLS = ['box_shell', 'host_shell', 'host_session_start', 'host_session_send', 'host_session_read', 'host_session_stop'] as const
