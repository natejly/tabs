import { app, webContents } from 'electron'
import { taskRows, type TaskPage, type TaskRow } from './taskManagerLogic'

/** The processes behind the app right now, for the Task Manager dialog. */
export function listTasks(): TaskRow[] {
  const pages: TaskPage[] = webContents.getAllWebContents().filter((w) => !w.isDestroyed() && w.getOSProcessId() > 0).map((w) => ({ pid: w.getOSProcessId(), title: w.getTitle(), url: w.getURL(), kind: w.getType() === 'webview' ? 'page' : 'app' }))
  return taskRows(app.getAppMetrics(), pages)
}
/** End one page process (a tab then shows Chromium's crash page and reloads). Only a pid listTasks calls an endable page. */
export function endTask(pid: number): boolean {
  if (!listTasks().some((t) => t.pid === pid && t.canEnd)) return false
  try { process.kill(pid); return true } catch { return false }
}
