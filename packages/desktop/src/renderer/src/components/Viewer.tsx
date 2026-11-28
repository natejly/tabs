import { lazy, Suspense, useEffect, useState } from 'react'
import { api } from '../api'
import { isBinaryFile, isHtmlName, markdownNotes } from '../lib/uploads'
import type { PanelItem } from '../lib/panel'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { ViewerLoading } from './viewer/ViewerStates'
import type { ViewerHost } from './viewer/ViewerHeader'

const CodeLog = lazy(() => import('../plugins/claude-code/CodeLog').then((m) => ({ default: m.CodeLog })))
const TerminalLog = lazy(() => import('../plugins/claude-code/CodeLog').then((m) => ({ default: m.TerminalLog })))
const CodeDiff = lazy(() => import('../plugins/claude-code/CodeDiff').then((m) => ({ default: m.CodeDiff })))
const TaskLogView = lazy(() => import('./TaskLogView').then((m) => ({ default: m.TaskLogView })))
const MeetingPage = lazy(() => import('../plugins/meetings/MeetingPage').then((m) => ({ default: m.MeetingPage })))
const DocCanvasView = lazy(() => import('../plugins/docs/DocCanvasView').then((m) => ({ default: m.DocCanvasView })))
const PreviewViewer = lazy(() => import('./PreviewViewer').then((m) => ({ default: m.PreviewViewer })))
const BrowserViewer = lazy(() => import('./BrowserViewer').then((m) => ({ default: m.BrowserViewer })))
const UiView = lazy(() => import('../plugins/genui/UiView').then((m) => ({ default: m.UiView })))

// Heavy viewers load on first use, so the first paint pays nothing for pdf.js or the grid.
const FileViewer = lazy(() => import('../plugins/docs/FileViewer'))

export interface ViewerProps extends ViewerHost {
  item: PanelItem
  /** The Bot "Ask about this" / "Ask to change this" goes to, when the host knows it (a workspace tab); else the file's Bot, else the chat's. */
  agentId?: string
}

const loading = (item: PanelItem) => <div className="viewer-body"><ViewerLoading name={item.title} /></div>

/** The side panel / Library viewer: picks the view by what the tab is. Every file kind wears the same ViewerHeader. Canvases, docs and text files use DocCanvasView, binary files FileViewer. */
export function Viewer(props: ViewerProps) {
  const codingOn = useDesktopPlugins().enabled.includes('coding')
  const { item } = props
  const fb = loading(item)
  if (item.type === 'meeting') return <Suspense fallback={fb}><MeetingPage item={item} /></Suspense>
  if (item.type === 'code' && item.id.startsWith('task:')) return <Suspense fallback={fb}><TaskLogView id={item.id.slice(5)} /></Suspense> // a background job's log: not a coding session
  if (item.type === 'code' && !codingOn) return null
  if (item.type === 'code') return <Suspense fallback={fb}>{item.id.startsWith('diff:') ? <CodeDiff id={item.id.slice(5)} /> : item.id.startsWith('term:') ? <TerminalLog id={item.id.slice(5)} /> : <CodeLog id={item.id} />}</Suspense> // a task's Log (its terminal) or Diff, opened from its card
  if (item.type === 'attachment') return <Suspense fallback={fb}><FileViewer {...props} /></Suspense>
  if (item.type === 'file') return <FileSwitch {...props} />
  if (item.type === 'preview') return <Suspense fallback={fb}><PreviewViewer {...props} /></Suspense>
  if (item.type === 'browser') return <Suspense fallback={fb}><BrowserViewer {...props} /></Suspense>
  if (item.type === 'ui') return <Suspense fallback={fb}><UiView {...props} /></Suspense>
  return <Suspense fallback={fb}><DocCanvasView {...props} /></Suspense>
}

/** A file tab may not know its kind yet (artifact cards carry no kind): ask the server once. */
function FileSwitch(props: ViewerProps) {
  const { item } = props
  const [kind, setKind] = useState<string | undefined>(item.kind)
  useEffect(() => {
    setKind(item.kind)
    if (!item.kind) api.file(item.id).then((f) => setKind(f.kind)).catch(() => setKind('md')) // a 404 or error shows in the text view
  }, [item.id, item.kind])
  const shown = markdownNotes(kind, item.title) ? 'md' : kind
  if (!shown) return loading(item)
  return isBinaryFile(shown) ? <Suspense fallback={loading(item)}><FileViewer {...props} /></Suspense> : <Suspense fallback={loading(item)}><DocCanvasView {...props} /></Suspense>
}
