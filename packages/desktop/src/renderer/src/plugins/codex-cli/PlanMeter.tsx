import type { CodexStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { PlanBars } from '../../components/PlanBars'
import '../../components/planbars.css'
import { codexApi } from './api'

/** ChatGPT plan usage bars (from the Codex CLI's account limits) for the model picker's ChatGPT route. Fails soft: no status, no bars. */
export function PlanMeter() {
  const [st, setSt] = useState<CodexStatus | null>(null)
  useEffect(() => { let live = true; codexApi.status().then((s) => live && setSt(s)).catch(() => undefined); return () => { live = false } }, [])
  return <PlanBars title="ChatGPT plan" windows={st?.auth === 'chatgpt' ? st.windows : undefined} />
}
