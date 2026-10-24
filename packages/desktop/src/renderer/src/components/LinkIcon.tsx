import { useEffect, useState } from 'react'
import { rawFetch } from '../api'
import { linkIconPlan } from '../lib/linkicons/known'

/** 14px mark before an external link. Nothing until the image has loaded, so a miss takes no space. */
export function LinkIcon({ href }: { href?: string }) {
  const [shown, setShown] = useState<string | null>(null)
  useEffect(() => {
    const plan = linkIconPlan(href)
    if (!plan) { setShown(null); return }
    let dead = false
    let blob: string | undefined
    const show = (src: string) => {
      const img = new Image()
      img.onload = () => { if (!dead) setShown(src) }
      img.onerror = () => { if (!dead) setShown(null) }
      img.src = src
    }
    setShown(null)
    if (plan.kind === 'known') show(plan.src)
    else {
      rawFetch(`/api/favicon?domain=${encodeURIComponent(plan.domain)}`)
        .then(async (r) => {
          if (!r.ok) throw new Error('miss')
          const b = await r.blob()
          if (dead) return
          blob = URL.createObjectURL(b)
          show(blob)
        })
        .catch(() => { if (!dead) setShown(null) })
    }
    return () => { dead = true; if (blob) URL.revokeObjectURL(blob) }
  }, [href])
  if (!shown) return null
  return <img className="link-icon" src={shown} alt="" width={14} height={14} />
}
