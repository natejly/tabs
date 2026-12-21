/** A copy of the environment for an agent CLI child: no Anthropic keys, nothing credential-named, and none of a parent Claude Code session's identity (CLAUDE_CODE_CHILD_SESSION stops the child persisting its transcript, so --resume fails). Core module: the git hardening (gitenv.ts) and the claude-code plugin (plugins/claude-code/term.ts re-exports it) both use it. */
export function childEnv(base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const e = { ...base }
  delete e.ANTHROPIC_API_KEY
  delete e.CLAUDE_KEY
  const gk = Object.keys(e).filter((k) => /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(k)) // a git config set is kept whole or dropped whole
  const dropGit = gk.some((k) => k.startsWith('GIT_CONFIG_VALUE_') && /(TOKEN|SECRET|PASSWORD|PASSWD|authorization|bearer|^(ghp|gho|github_pat|sk)[-_])/i.test(e[k] ?? ''))
  for (const k of Object.keys(e)) if (gk.includes(k) ? dropGit : /^(CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|AI_AGENT|CLAUDE_EFFORT|CLAUDE_CODE_(DISABLE_BACKGROUND_TASKS|ENTRYPOINT|SESSION_ID|CHILD_SESSION|SESSION_ATTENDED|EXECPATH|REMOTE_SESSION_ID|CONTAINER_ID|MESSAGING_.*))$/.test(k) || /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|_SK$|_DSN$|_CREDENTIALS$)/i.test(k) || k === 'KUBECONFIG' || (/^BOATHOUSE_/.test(k) && k !== 'BOATHOUSE_SESSION') || /:\/\/[^/\s:@]+:[^/\s@]+@/.test(e[k] ?? '')) delete e[k]
  return e
}
