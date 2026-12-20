/** Chrome's Task Manager (Window > Task Manager): one row per process, pages named by their tab. Pure: no electron imports, so tests load it directly. */
export interface TaskMetric { pid: number; type: string; name?: string; memory: { workingSetSize: number }; cpu: { percentCPUUsage: number } }
export interface TaskPage { pid: number; title: string; url: string; kind: 'page' | 'app' }
export interface TaskRow { pid: number; name: string; kind: 'page' | 'app' | 'process'; memoryMB: number; cpu: number; /** A page process the owner may end (never the app window or a helper). */ canEnd: boolean }

/** Memory (workingSetSize is KB) and CPU per process, biggest first; a page keeps its title (or address), anything else its Electron type. */
export function taskRows(metrics: TaskMetric[], pages: TaskPage[]): TaskRow[] {
  const by = new Map(pages.map((p) => [p.pid, p]))
  return metrics.map((m): TaskRow => {
    const p = by.get(m.pid)
    return { pid: m.pid, name: p ? p.title || p.url || 'Untitled' : m.name || m.type, kind: p ? p.kind : 'process', memoryMB: Math.round(m.memory.workingSetSize / 1024), cpu: Math.round(m.cpu.percentCPUUsage * 10) / 10, canEnd: p?.kind === 'page' }
  }).sort((a, b) => b.memoryMB - a.memoryMB)
}
