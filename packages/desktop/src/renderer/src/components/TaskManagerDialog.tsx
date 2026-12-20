import { useEffect, useState } from 'react'
import { Button, Modal } from '../ui'
import { on } from '../lib/bus'

type Row = NonNullable<Window['desktop']['taskManager']> extends { list(): Promise<infer R> } ? R extends (infer E)[] ? E : never : never

/** Window > Task Manager (Chrome's): every process behind the app with its memory and CPU, refreshed every 2 s; a page's process can be ended (its tab then reloads). */
export function TaskManagerDialog() {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<Row[]>([])
  useEffect(() => on('open-task-manager', () => setOpen(true)), [])
  useEffect(() => {
    if (!open) return
    let dead = false
    const tick = () => void window.desktop.taskManager?.list().then((r) => { if (!dead) setRows(r) }).catch(() => {})
    tick()
    const t = setInterval(tick, 2000)
    return () => { dead = true; clearInterval(t) }
  }, [open])
  if (!open) return null
  const tm = window.desktop.taskManager
  return (
    <Modal title="Task Manager" size="lg" onClose={() => setOpen(false)} footer={<span className="hint">{rows.length} processes</span>}>
      <table className="task-table" aria-label="Processes" style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr><th align="left">Task</th><th align="right">Memory</th><th align="right">CPU</th><th /></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.pid}>
              <td className="truncate" style={{ maxWidth: 360 }}>{r.name}</td>
              <td align="right">{r.memoryMB} MB</td>
              <td align="right">{r.cpu}%</td>
              <td align="right">{r.canEnd && <Button type="button" size="sm" variant="ghost" onClick={() => void tm?.end(r.pid)}>End process</Button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  )
}
