// Ubuntu 23.10+ lets only programs with an AppArmor profile create the user namespaces a command sandbox is built from: say so, with the fix to copy.
// The owner runs the commands; nothing here changes the system, and no sandbox is ever dropped for them.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const apparmorRestricted = (platform: string = process.platform, read = (f: string): string => readFileSync(f, 'utf8')): boolean => {
  if (platform !== 'linux') return false
  try { return read('/proc/sys/kernel/apparmor_restrict_unprivileged_userns').trim() === '1' } catch { return false }
}

export function sandboxFix(engine: 'Cursor' | 'Codex', program: string): string {
  const name = `tabs-${engine.toLowerCase()}-sandbox`
  return `This system is blocking ${engine}'s command sandbox: AppArmor does not let ${program} create a user namespace, so ${engine} cannot run commands in this mode.
Allow it once, in a terminal:

\`\`\`sh
sudo tee /etc/apparmor.d/${name} <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile ${name} "${program}" flags=(unconfined) {
  userns,
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/${name}
\`\`\`

Then send your message again. Or switch this session to Skip permissions, which runs commands with no sandbox at all.`
}

/** Exit status of Cursor's own `cursorsandbox --preflight-only`: 2 means it cannot sandbox here. It deletes the policy file it is given. */
export async function cursorPreflight(helper: string): Promise<{ code: number; err: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'tabs-sandbox-probe-'))
  try {
    const policy = join(dir, 'policy.json')
    await writeFile(policy, JSON.stringify({ sandbox: { type: 'workspace_readonly', cwd: dir } }))
    return await new Promise((done) => execFile(helper, ['--policy', policy, '--preflight-only', '--', '/bin/true'], { timeout: 10_000 }, (e, _out, err) => done({ code: e ? Number((e as { code?: unknown }).code) || 1 : 0, err: String(err) })))
  } finally { await rm(dir, { recursive: true, force: true }) }
}

/** The fix to show when Cursor's sandbox cannot start because of AppArmor; undefined when it can, or when that cannot be told. */
export async function cursorBlocked(helper: string | undefined, o: { restricted?: boolean; preflight?: typeof cursorPreflight } = {}): Promise<string | undefined> {
  if (!helper || !(o.restricted ?? apparmorRestricted())) return undefined
  const r = await (o.preflight ?? cursorPreflight)(helper).catch(() => undefined)
  return r?.code === 2 && /user namespace|unshare/i.test(r.err) ? sandboxFix('Cursor', helper) : undefined
}

/** What bubblewrap (Codex's Linux sandbox) prints when it may not make its namespaces. */
const BWRAP_DENIED = /bwrap: (setting up uid map|No permissions to create new namespace|loopback: Failed|Creating new namespace failed)/

/** A Codex command's output with the fix after it, when it shows the sandbox never started. */
export function codexSandboxNote(output: string, o: { restricted?: boolean; bwrap?: string } = {}): string | undefined {
  if (!BWRAP_DENIED.test(output) || !(o.restricted ?? apparmorRestricted())) return undefined
  const bwrap = o.bwrap ?? (existsSync('/usr/bin/bwrap') ? '/usr/bin/bwrap' : undefined)
  return bwrap ? sandboxFix('Codex', bwrap) : "This system is blocking Codex's command sandbox. Install bubblewrap (sudo apt install bubblewrap), then try again: Tabs will show the one profile it needs."
}
