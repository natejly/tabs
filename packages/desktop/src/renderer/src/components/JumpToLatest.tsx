import { useCallback, useEffect, useState, type RefObject } from 'react'
import { Button } from '../ui'
import { Icon } from './icons'
import { t } from '../../../shared/i18n'
import './jump-to-latest.css'

/** The "Jump to latest" button of every transcript: centred, just above the composer. Callers decide when it shows. */
export function JumpToLatest({ onClick, className = '' }: { onClick(): void; className?: string }) {
  return <Button onClick={onClick} aria-label={t('Jump to latest')} className={`icon jump-latest ${className}`}><span style={{ display: 'flex', transform: 'rotate(90deg)' }}><Icon name="chevron" /></span></Button>
}

/** Scroll-position state for a scroller that has none of its own: `away` is true once the reader is more than `slack` px above the bottom; `jump` scrolls smoothly (instantly under reduced motion) to the bottom (then `onJump`, so a follow-the-tail flag can be re-armed). */
export function useJumpToLatest(box: RefObject<HTMLElement | null>, onJump?: () => void, slack = 80) {
  const [away, setAway] = useState(false)
  const measure = useCallback(() => { const el = box.current; if (el) setAway(el.scrollHeight - el.scrollTop - el.clientHeight > slack) }, [box, slack])
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.addEventListener('scroll', measure, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    ro?.observe(el)
    return () => { el.removeEventListener('scroll', measure); ro?.disconnect() }
  }, [box, measure])
  const jump = () => { const el = box.current; if (!el) return; onJump?.(); el.scrollTo({ top: el.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }
  return { away, jump }
}
