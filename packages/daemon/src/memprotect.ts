import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { setPriority, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'

// Linux memory-pressure protection: agent children run at lower priority and are the OOM killer's first pick,
// and `service protect` (sudo) lowers the OOM score of the daemon's user manager and, on request, tailscaled and sshd.

export const CHILD_NICE = 10
export const CHILD_OOM_ADJ = 500
export const PROTECT_OOM_ADJ = -900

/** Best effort, Linux only: a child that cannot be reniced (gone, no /proc) simply runs as before. Raising a score needs no privilege. */
export function deprioritize(pid: number, platform = process.platform, write: (file: string, v: string) => void = writeFileSync): void {
  if (platform !== 'linux') return
  try { setPriority(pid, CHILD_NICE) } catch { /* gone */ }
  try { write(`/proc/${pid}/oom_score_adj`, String(CHILD_OOM_ADJ)) } catch { /* gone */ }
}

export interface ProtectTarget { unit: string; adj: number }
export const dropInPath = (unit: string) => `/etc/systemd/system/${unit}.d/boathouse-oom.conf`
export const dropIn = (adj: number) => `# Written by boathouse-daemon service protect\n[Service]\nOOMScoreAdjust=${adj}\n`

/** The daemon runs in the user's systemd manager (a user unit may not lower its own score), so the manager gets the drop-in; tailscaled and sshd are system units. */
export function protectTargets(o: { tailscale?: boolean; ssh?: boolean }, uid = userInfo().uid): ProtectTarget[] {
  return [
    { unit: `user@${uid}.service`, adj: -500 },
    ...(o.tailscale ? [{ unit: 'tailscaled.service', adj: PROTECT_OOM_ADJ }] : []),
    ...(o.ssh ? [{ unit: 'ssh.service', adj: PROTECT_OOM_ADJ }] : []),
  ]
}

export type Sudo = (args: string[]) => void
const sudo: Sudo = (args) => { execFileSync('sudo', args, { stdio: 'inherit' }) }

/** `service protect` (and `--undo`): writes or removes the drop-ins through sudo and reloads systemd. The new score applies at the next start of each unit. */
export function protect(o: { tailscale?: boolean; ssh?: boolean; undo?: boolean }, platform = process.platform, run: Sudo = sudo): { ok: boolean; message: string } {
  if (platform !== 'linux') return { ok: false, message: 'Memory-pressure protection is for Linux (systemd).' }
  const ts = protectTargets(o)
  const dir = mkdtempSync(join(tmpdir(), 'gb-oom-'))
  try {
    for (const t of ts) {
      if (o.undo) { run(['rm', '-f', dropInPath(t.unit)]); continue }
      const src = join(dir, t.unit); writeFileSync(src, dropIn(t.adj))
      run(['install', '-D', '-m', '644', src, dropInPath(t.unit)])
    }
    run(['systemctl', 'daemon-reload'])
  } catch (e) { return { ok: false, message: `sudo failed: ${(e as Error).message}` } } finally { rmSync(dir, { recursive: true, force: true }) }
  return { ok: true, message: `${o.undo ? 'Removed' : 'Wrote'} OOM drop-ins for ${ts.map((t) => t.unit).join(', ')}. They apply when each unit next starts (log out and in, or restart it).` }
}
