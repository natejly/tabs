import { api } from '../../api'
import { emit } from '../../lib/bus'
import type { PaletteAction } from '../../lib/pluginActions'
import { openWebTab } from '../../lib/webTab'

/** ⌘K "Forwarded ports" (T3): forward a port of a linked server to this computer's localhost, open it, copy its address, stop it. Read each time ⌘K opens; nothing shows while no linked server lets ports through. */
export async function paletteActions(): Promise<PaletteAction[]> {
  const r = await api.remotePorts().catch(() => null)
  if (!r) return []
  const out: PaletteAction[] = []
  const bot = (env: { agentId?: string; homeBotId?: string }) => env.agentId ?? env.homeBotId ?? ''
  const addr = (port: number) => `http://localhost:${port}`
  if (r.peers.some((p) => p.any)) out.push({ id: 'ports-forward', label: 'Forwarded ports: forward a port…', detail: 'Type the port on a linked server', keywords: 'port forward tunnel remote localhost environment', run: () => { emit('new-tab'); setTimeout(() => emit('newtab-text', 'forward '), 250) } })
  for (const p of r.peers) for (const x of p.ports) {
    if (r.forwards.some((f) => f.peer === p.id && f.remotePort === x.port)) continue
    out.push({ id: `ports-fwd-${p.id}-${x.port}`, label: `Forwarded ports: forward ${p.name}:${x.port}`, detail: x.name, keywords: 'port forward tunnel remote localhost', async run(env) {
      try { const { forward: f } = await api.forwardPort(p.id, x.port); openWebTab(bot(env), addr(f.localPort)); env.toast(`${p.name}:${x.port} is at localhost:${f.localPort}`) } catch (e) { env.toast(e instanceof Error ? e.message : 'Could not forward that port') }
    } })
  }
  for (const f of r.forwards) {
    const what = `${f.peerName}:${f.remotePort} (localhost:${f.localPort})`
    out.push(
      { id: `ports-open-${f.id}`, label: `Forwarded ports: open ${what}`, keywords: 'port forward open localhost', run: (env) => openWebTab(bot(env), addr(f.localPort)) },
      { id: `ports-copy-${f.id}`, label: `Forwarded ports: copy address of ${what}`, keywords: 'port forward copy url', run: async (env) => { await navigator.clipboard.writeText(addr(f.localPort)).catch(() => {}); env.toast('Address copied') } },
      { id: `ports-stop-${f.id}`, label: `Forwarded ports: stop ${what}`, keywords: 'port forward stop unforward close', run: async (env) => { await api.unforwardPort(f.id).catch(() => {}); env.toast('Stopped forwarding') } },
    )
  }
  return out
}
