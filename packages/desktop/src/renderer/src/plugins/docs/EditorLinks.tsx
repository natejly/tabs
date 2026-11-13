import { useEffect, useState } from 'react'
import { api } from '../../api'

/** Open in VS Code / Reveal in Finder, for a file that has a path on this machine (every text file of a Bot's folder does; a pop-out or a remote server has no such path, so nothing shows). */
export function EditorLinks({ fileId, name }: { fileId: string; name: string }) {
  const desk = typeof window !== 'undefined' ? window.desktop : undefined
  const [path, setPath] = useState<string | null>(null)
  const [err, setErr] = useState(false)
  useEffect(() => {
    setPath(null); setErr(false)
    if (typeof desk?.openInEditor !== 'function') return
    let dead = false
    api.fileLocation(fileId).then((l) => { if (!dead) setPath(l.file ?? null) }).catch(() => { if (!dead) setPath(null) })
    return () => { dead = true }
  }, [fileId, name]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!path || !desk) return null
  return (
    <>
      <button type="button" className="btn sm ghost" title={err ? 'That file is not on this Mac' : 'Open this file in VS Code (the default app if VS Code is not installed)'} aria-invalid={err}
        onClick={() => void desk.openInEditor(path).then((r) => setErr(r === false)).catch(() => setErr(true))}>Open in VS Code</button>
      {typeof desk.revealPath === 'function' && <button type="button" className="btn sm ghost" onClick={() => void desk.revealPath(path).then((ok) => setErr(!ok)).catch(() => setErr(true))}>Reveal</button>}
    </>
  )
}
