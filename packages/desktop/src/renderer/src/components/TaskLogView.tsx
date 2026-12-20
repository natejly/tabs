import { useEffect, useState } from 'react'
import { api } from '../api'
import { useApp } from '../context'
import { Skeleton } from '../ui'
import { useViewActive } from './KeepAlive'
import { t } from '../../../shared/i18n'

/** A background job's log (the tail the server keeps), polled while the job runs. Opened from the Computer tab's Sessions list as a tab of its own. */
export function TaskLogView({ id }: { id: string }) {
  const { tasks } = useApp()
  const running = tasks.find((t) => t.id === id)?.status === 'running'
  const [tail, setTail] = useState<string | null>(null)
  const viewActive = useViewActive()
  useEffect(() => {
    let dead = false
    const load = () => api.taskLog(id).then((r) => { if (!dead) setTail(r.tail) }).catch(() => { if (!dead) setTail((t) => t ?? '') })
    load()
    const t = running && viewActive ? setInterval(load, 2000) : undefined
    return () => { dead = true; if (t) clearInterval(t) }
  }, [id, running, viewActive])
  if (tail === null) return <div className="viewer-body"><Skeleton lines={4} /></div>
  return <div className="viewer-body"><pre className="task-log" tabIndex={0} aria-label={t('Job log')}>{tail || 'No output yet.'}</pre></div>
}
