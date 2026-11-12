import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { api } from '../api'
import { requestPane } from '../lib/bus'
import { isBinaryFile, isHtmlName, markdownNotes } from '../lib/uploads'
import type { PanelItem } from '../lib/panel'
import { useDesktopPlugins } from '../lib/useDesktopPlugins'
import { Skeleton } from '../ui'
import type { MenuHost } from '../plugins/docs/ViewerMore'

const CodeSessionPage = lazy(() => import('../plugins/coding/CodeSessionPage').then((m) => ({ default: m.CodeSessionPage })))
const MeetingPage = lazy(() => import('../plugins/meetings/MeetingPage').then((m) => ({ default: m.MeetingPage })))
const DocCanvasView = lazy(() => import('../plugins/docs/DocCanvasView').then((m) => ({ default: m.DocCanvasView })))
const UiView = lazy(() => import('../plugins/genui/UiView').then((m) => ({ default: m.UiView })))

// Heavy viewers load on first use, so the first paint pays nothing for pdf.js or the grid.
const FileViewer = lazy(() => import('../plugins/docs/FileViewer'))

interface Props { item: PanelItem; onClose?: () => void; actions?: ReactNode; fullscreen?: boolean
  /** The host is a side-pane tab: the tab already shows the title and a close, so the header repeats neither. */
  tabbed?: boolean
  /** The host merges the viewer's overflow items into its own menu (see ViewerMenu). */
  menuHost?: MenuHost
  /** Top row before the title (e.g. a back arrow); the title and version move up into it. */
  lead?: ReactNode }

const loading = <div className="viewer-body"><p className="hint pad">Loading viewer…</p><Skeleton lines={4} /></div>

/** The side panel / Library viewer: picks the view by what the tab is. Canvases, docs and text files keep the editable DocCanvasView. */
export function Viewer(props: Props) {
  const codingOn = useDesktopPlugins().enabled.includes('coding')
  const { item } = props
  if (item.type === 'meeting') return <Suspense fallback={loading}><MeetingPage item={item} /></Suspense>
  if (item.type === 'code' && !codingOn) return null
  if (item.type === 'code' && item.id === 'home') return <CodeHome onClose={props.onClose} />
  if (item.type === 'code') return <Suspense fallback={loading}><CodeSessionPage id={item.id} kind={item.kind} onClose={props.onClose} /></Suspense>
  if (item.type === 'attachment') return <Suspense fallback={loading}><FileViewer {...props} /></Suspense>
  if (item.type === 'file') return <FileSwitch {...props} />
  if (item.type === 'ui') return <Suspense fallback={loading}><UiView {...props} /></Suspense>
  return <Suspense fallback={loading}><DocCanvasView {...props} fullscreen={props.fullscreen} /></Suspense>
}

/** Old `{ type: 'code', id: 'home' }` links open the Coding tab. */
function CodeHome({ onClose }: { onClose?: () => void }) {
  useEffect(() => { requestPane('Coding'); onClose?.() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="hint">Opening Coding…</p>
}

/** A file tab may not know its kind yet (artifact cards carry no kind): ask the server once. */
function FileSwitch(props: Props) {
  const { item } = props
  const [kind, setKind] = useState<string | undefined>(item.kind)
  useEffect(() => {
    setKind(item.kind)
    if (!item.kind) api.file(item.id).then((f) => setKind(f.kind)).catch(() => setKind('md')) // a 404 or error shows in the text view
  }, [item.id, item.kind])
  const shown = markdownNotes(kind, item.title) ? 'md' : kind
  if (!shown) return loading
  const startEditing = props.fullscreen ? false : (shown !== 'md' && !isHtmlName(item.title))
  return isBinaryFile(shown) ? <Suspense fallback={loading}><FileViewer {...props} /></Suspense> : <Suspense fallback={loading}><DocCanvasView {...props} startEditing={startEditing} fullscreen={props.fullscreen} /></Suspense>
}
