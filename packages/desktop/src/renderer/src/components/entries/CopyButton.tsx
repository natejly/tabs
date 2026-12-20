import { useEffect, useRef, useState } from 'react'
import { Button } from '../../ui'
import { notifyError } from '../../context'
import { t as tl } from '../../../../shared/i18n'

/** Small "Copy" that says "Copied" for a moment. For blocks inside an expanded card (tool input and output). */
export function CopyButton({ text, label = 'Copy', what }: { text: string; label?: string; /** Read with the action, e.g. "input": "Copy input". */ what?: string }) {
  const [done, setDone] = useState(false)
  const t = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(t.current), [])
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => { setDone(true); clearTimeout(t.current); t.current = setTimeout(() => setDone(false), 1500) }).catch(notifyError)
  }
  return (
    <Button variant="ghost" size="sm" className={`copy-chip${done ? ' copied' : ''}`} icon={done ? 'check' : 'copy'} aria-label={done ? tl('Copied') : what ? `${label} ${what}` : label} onClick={copy}>
      {done ? tl('Copied') : label}
    </Button>
  )
}
