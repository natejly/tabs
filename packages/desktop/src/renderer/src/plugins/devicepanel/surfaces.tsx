import { useEffect, useRef, useState, type FC } from 'react'
import { req } from '../../api'
import { DeviceLauncher, DeviceView, setFloat, useFloat } from './DeviceTab'

/** The floating device: shown over the chat when the owner presses Float, or when a Bot opens a device (and Settings > Devices > Float a device a Bot opens is on). Drag the strip on top to move it. */
function DeviceFloat() {
  const fl = useFloat()
  const seen = useRef(Date.now())
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  useEffect(() => {
    let dead = false
    const poll = () => { if (document.hidden) return; req<{ useDevices: boolean; float: boolean; opened: string | null; at: number }>('GET', '/api/devicepanel/state').then((s) => { if (dead || !s.useDevices) return; if (s.at > seen.current) { seen.current = s.at; if (s.opened && s.float) setFloat(true, s.opened); else if (!s.opened) setFloat(false) } }).catch(() => undefined) } // ponytail: 3 s poll; a hub channel would need a core event type
    poll(); const t = setInterval(poll, 3000)
    return () => { dead = true; clearInterval(t) }
  }, [])
  if (!fl.on) return null
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect(), dx = e.clientX - box.left, dy = e.clientY - box.top
    const mv = (m: PointerEvent) => setPos({ x: Math.max(0, Math.min(window.innerWidth - 80, m.clientX - dx)), y: Math.max(0, Math.min(window.innerHeight - 40, m.clientY - dy)) })
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up)
  }
  return (
    <div className="dv-float" data-testid="device-float" style={pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined}>
      <div className="dv-grip" onPointerDown={move} />
      <DeviceView floatMode onClose={() => setFloat(false)} />
    </div>
  )
}

export const panels: Record<string, FC<{ agentId?: string }>> = { devicepanel: DeviceLauncher, devicefloat: DeviceFloat }
