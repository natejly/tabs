import type { Agent, Machine } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/** What a Bot should know about a computer's system, from what its daemon reported. */
export function systemOf(m: Machine): { os: string; shell: string; paths: string } {
  const p = m.platform ?? 'darwin'
  if (p === 'darwin') return { os: 'macOS', shell: 'zsh', paths: '/Users/…' }
  if (p === 'win32') return { os: 'Windows', shell: 'sh', paths: 'C:\\Users\\…' }
  return { os: 'Linux', shell: 'sh', paths: '/home/…' }
}

/** The owner's setting for this Bot in words: "Auto", "Cloud", "Local" or a computer's name. */
export function runOnLabel(ctx: Ctx, agent: Agent): string {
  const s = ctx.settings.get()
  const pinned = agent.agentBox ?? s.agentBox
  if (pinned) return ctx.bridge.machines.get(pinned)?.label ?? 'a computer that is no longer paired'
  const mode = agent.runOn ?? s.runOn ?? 'auto'
  return mode === 'cloud' ? 'Cloud' : mode === 'local' ? 'Local' : 'Auto'
}

/**
 * The Bot's "Your computers" block (cached with the prompt, so it holds nothing that flaps: no online state, no "local", which depends on who is typing).
 * Every paired computer with its system and shell, the cloud one marked (the computer the server runs on), and the rule for where work runs.
 */
export function computersBlock(ctx: Ctx, agent: Agent): string | undefined {
  const machines = ctx.bridge.listMachines().filter((m) => m.platform !== 'ios')
  if (!machines.length) return undefined
  const home = machines.find((m) => m.home)
  const lines = machines.map((m) => {
    const { os, shell, paths } = systemOf(m)
    return `- ${m.label}: ${os}, ${shell}, paths like ${paths}${m.machineId === home?.machineId ? ', cloud (the server runs here)' : ''}`
  })
  return [
    'Your computers (host_* tools):',
    ...lines,
    `You can run commands and read or write files on ANY of them that is online: pass its name as \`machine\`. To do the same thing on several, make one call per computer, one after another. Each follows its own shell, paths and Commands setting.`,
    `The local computer is the one the owner is typing on right now (each message says which is online and which is local; "my Mac" or "my computer" means that one, whatever its system). Routines and other unattended runs have no local computer.`,
    `When you leave \`machine\` out, Tabs picks by the owner's "Run work on" setting for you: ${runOnLabel(ctx, agent)}. Auto means the cloud computer; use the local one only when the task needs it: iMessage, screen control, Chrome logins or the owner's own Chrome, files that exist only there (such as /Users/… paths), or when the owner asks for it (then pass \`machine\`). A computer that is offline is skipped with a visible notice, never silently.`,
  ].join('\n')
}

/** Per owner message: which computers are online now and which is local. Kept out of the cached prompt, where it would change the prefix every time a computer drops. */
export function computersNow(ctx: Ctx, agent: Agent): string | undefined {
  const machines = ctx.bridge.listMachines().filter((m) => m.platform !== 'ios')
  if (!machines.length) return undefined
  const local = ctx.bridge.localMachine(agent.id, true)
  const cloud = ctx.bridge.cloudMachine(local)
  const states = machines.map((m) => `${m.label} ${m.online ? 'online' : 'offline'}${[m.machineId === cloud?.machineId ? 'cloud' : '', m.machineId === local?.machineId ? 'local, where the owner is using Tabs now' : ''].filter(Boolean).map((r) => ` (${r})`).join('')}`)
  return `<computers>${states.join('; ')}.${local ? '' : ' No computer with the Tabs app open is connected: work that needs the local computer cannot run until the owner opens Tabs.'}</computers>`
}
