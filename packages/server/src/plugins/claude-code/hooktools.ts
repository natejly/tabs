import fs from 'node:fs'

// The pty runs under `env -i` (no PATH), so the hook commands name each tool by absolute path. Candidates cover macOS and
// Linux (merged-/usr Ubuntu has both /bin and /usr/bin); `curl` is the one a minimal Ubuntu install may lack.
const CANDIDATES = {
  tr: ['/usr/bin/tr', '/bin/tr'],
  sed: ['/usr/bin/sed', '/bin/sed'],
  head: ['/usr/bin/head', '/bin/head'],
  cat: ['/bin/cat', '/usr/bin/cat'],
  curl: ['/usr/bin/curl', '/bin/curl', '/usr/local/bin/curl'],
} as const
export type HookTool = keyof typeof CANDIDATES

/** Absolute paths for every tool the interactive-session hooks call, or the names that are missing. */
export function hookTools(exists: (p: string) => boolean = fs.existsSync): { paths: Record<HookTool, string> } | { missing: HookTool[] } {
  const paths = {} as Record<HookTool, string>
  const missing: HookTool[] = []
  for (const [name, list] of Object.entries(CANDIDATES) as [HookTool, readonly string[]][]) {
    const hit = list.find(exists)
    if (hit) paths[name] = hit
    else missing.push(name)
  }
  return missing.length ? { missing } : { paths }
}

/** What the owner reads when the terminal view cannot start. */
export const missingToolNote = (missing: HookTool[]): string =>
  `Interactive coding sessions need ${missing.map((m) => `\`${m}\``).join(', ')}, which ${missing.length > 1 ? "aren't" : "isn't"} installed here. On Ubuntu run \`sudo apt-get install -y ${missing.includes('curl') ? 'curl' : 'coreutils sed'}\`. This session runs without the terminal view instead.`
