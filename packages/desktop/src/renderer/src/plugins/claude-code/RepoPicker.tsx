import { useEffect, useState } from 'react'
import { errText } from '../../api'
import { codeApi, type CodeCandidate } from './api'
import { Button } from '../../ui'

/** Pick the folder a session runs in: recent Claude Code folders in one click, or the native folder dialog. The pick is saved to the approved repos. */
export function RepoPicker({ onPicked }: { onPicked(repoId: string): void }) {
  const [list, setList] = useState<CodeCandidate[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { codeApi.candidates().then(setList).catch(() => setList([])) }, [])
  const pick = async (path: string | null) => {
    if (!path) return
    setBusy(true); setErr(null)
    try { onPicked((await codeApi.addRepo(path)).repoId) } catch (e) { setErr(errText(e)); setBusy(false) }
  }
  return (
    <div className="stack gap-2" role="group" aria-label="Choose a repo folder">
      {list.length > 0 && (
        <ul className="code-list">
          {list.map((c) => (
            <li key={c.path} className="code-row">
              <div className="grow stack"><strong className="truncate">{c.label}</strong><span className="hint truncate mono">{c.path}</span></div>
              <Button type="button" disabled={busy} onClick={() => void pick(c.path)} size="sm">Use</Button>
            </li>
          ))}
        </ul>
      )}
      <div><Button type="button" disabled={busy} onClick={() => void window.desktop.pickFolder().then(pick).catch((e) => setErr(errText(e)))} size="sm">Choose folder…</Button></div>
      {err && <div className="error-text" role="alert">{err}</div>}
    </div>
  )
}
