/** A tripwire, not a sandbox: obvious delete/reset/force shapes in a shell command. A clever command can slip past; the approval modes still apply. */
const SEG = '[^;&|\\n]*'
const PATTERNS: RegExp[] = [
  /\brm\s+(?:-\S*[rRf]\S*|--recursive|--force)(?:\s|$)/,
  /\brm\s+(?:-\S+\s+)*[^\s;&|-][^\s;&|]*\s+[^\s;&|-]/,
  /\b(?:rmdir|shred|truncate|mkfs\S*)\b/,
  new RegExp(`\\bfind\\b${SEG}\\s-delete\\b`),
  new RegExp(`\\bgit\\s+push\\b${SEG}(?:\\s--force\\S*|\\s-\\w*f\\w*(?=\\s|$)|\\s\\+\\S)`),
  /\bgit\s+reset\s+(?:\S+\s+)*--hard\b/,
  new RegExp(`\\bgit\\s+clean\\b${SEG}\\s-\\w*[fdx]`),
  new RegExp(`\\bgit\\s+branch\\b${SEG}\\s-D\\b`),
  /\bgit\s+(?:checkout(?:\s+--)?|restore)\s+\.(?:\s|$)/,
  /\bgit\s+stash\s+(?:drop|clear)\b/,
  new RegExp(`\\bdd\\b${SEG}\\bof=`),
  /\bDROP\s+(?:TABLE|DATABASE)\b/i,
  /\bTRUNCATE\b/i,
  /\bDELETE\s+FROM\b(?![^;]*\bWHERE\b)/i,
  /\bkill\s+-(?:9|KILL|SIGKILL)\b/,
  /\b(?:killall|pkill|shutdown|reboot|halt)\b/,
  new RegExp(`\\b(?:chmod|chown)\\b${SEG}\\s-\\w*R\\w*${SEG}\\s(?:/|~)(?:\\s|$|/)`),
  /\bdocker\s+(?:system\s+prune|rm\s+-f|volume\s+rm)\b/,
]

export const isDestructive = (cmd: string): boolean => PATTERNS.some((p) => p.test(cmd))
