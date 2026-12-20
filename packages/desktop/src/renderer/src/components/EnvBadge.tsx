import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { envLabel } from '../lib/envLabel'
import './envBadge.css'

/** Settings > Appearance > Dev and Nightly marker: a version pill, or a striped top edge, on development and nightly builds only. */
export function EnvBadge() {
  const { settings } = useApp()
  const [version, setVersion] = useState('')
  useEffect(() => { window.desktop?.appVersion?.().then(setVersion).catch(() => {}) }, [])
  const label = envLabel(version, import.meta.env.DEV)
  const mode = settings.envBadge ?? 'pill'
  useEffect(() => {
    const el = document.documentElement
    if (label && mode === 'artwork') el.dataset.envArt = label.toLowerCase(); else delete el.dataset.envArt
    return () => { delete el.dataset.envArt }
  }, [label, mode])
  if (!label || mode !== 'pill') return null
  return <div className="env-pill" role="note" aria-label={`${label} build ${version}`}>{label}{version ? ` ${version}` : ''}</div>
}
