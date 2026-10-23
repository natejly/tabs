import { useEffect, useState } from 'react'

const KEY = 'boathouse.tweaker'

export const tweakerOn = (): boolean => {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setTweaker(on: boolean): void {
  localStorage.setItem(KEY, on ? '1' : '0')
  window.dispatchEvent(new Event('tweaker'))
}

export function useTweaker(): boolean {
  const [on, set] = useState(tweakerOn)
  useEffect(() => {
    const sync = () => set(tweakerOn())
    window.addEventListener('tweaker', sync)
    window.addEventListener('storage', sync)
    return () => { window.removeEventListener('tweaker', sync); window.removeEventListener('storage', sync) }
  }, [])
  return on
}
