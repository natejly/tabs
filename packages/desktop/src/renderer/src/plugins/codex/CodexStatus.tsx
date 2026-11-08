import { useEffect, useState } from 'react'
import { codexApi } from './api'

/** One status line for the Codex CLI: installed, and signed in (method word only). */
export function CodexStatus({ setting }: { setting?: string }) {
  const [st, setSt] = useState<{ installed: boolean; loggedIn: boolean; method?: string } | null>(null)
  useEffect(() => { codexApi.status().then(setSt).catch(() => setSt(null)) }, [])
  if (!st) return null
  const text = !st.installed ? 'Not installed · brew install --cask codex or npm i -g @openai/codex'
    : st.loggedIn ? `Installed · Signed in${st.method ? ` (${st.method})` : ''}`
    : 'Installed · Not signed in · run codex login in Terminal'
  return <p className="hint" role="status" data-setting={setting}>{text}</p>
}
