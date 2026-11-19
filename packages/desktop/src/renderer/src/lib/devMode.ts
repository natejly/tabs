import { useEffect, useState } from 'react'

const KEY = 'boathouse.dev'
const LEGACY_KEY = 'boathouse.tweaker' // pre-rename; read as a fallback

export const devModeOn = (): boolean => {
  try { return (localStorage.getItem(KEY) ?? localStorage.getItem(LEGACY_KEY)) === '1' } catch { return false }
}

export function setDevModeLocal(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0')
  localStorage.removeItem(LEGACY_KEY)
  window.dispatchEvent(new Event('dev'))
}

export function useDevMode(): boolean {
  const [on, set] = useState(devModeOn)
  useEffect(() => {
    const sync = () => set(devModeOn())
    window.addEventListener('dev', sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener('dev', sync); window.removeEventListener('storage', sync) }
  }, [])
  return on
}
