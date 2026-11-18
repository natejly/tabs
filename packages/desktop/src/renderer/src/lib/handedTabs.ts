import { useEffect, useState } from 'react'

/** Which owner webviews (by guest id) are handed to a Bot right now, from desktop main (it holds the grants). */
export function useHandedTabs(): Map<number, string> {
  const [m, setM] = useState<Map<number, string>>(new Map())
  useEffect(() => {
    const d = window.desktop.botweb
    if (!d) return
    let dead = false
    void d.handedTabs().then((l) => { if (!dead) setM(new Map(l.map((x) => [x.guestId, x.agentId]))) }).catch(() => {})
    const off = d.onHanded((e) => setM((p) => { const n = new Map(p); if (e.agentId) n.set(e.guestId, e.agentId); else n.delete(e.guestId); return n }))
    return () => { dead = true; off() }
  }, [])
  return m
}
