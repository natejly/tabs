import { createElement, useEffect } from 'react'
import type { TabViewProps } from '../lib/tabKinds'
import { DL_PARTITION, viewUrl } from '../../../shared/downloads'

/**
 * `dlview` tab: a downloaded file shown by the browser's own viewer (PDF, image, text, audio, video; HTML and SVG with scripts and network off).
 * It loads `tabsdl://f/<id>/<name>` in a cookie-less in-memory partition, so the page never gets the web session or a file address; main (main/downloads.ts) serves exactly
 * that one file and re-checks the id on every request. `tab.ref` is the download id.
 */
export function DownloadTab({ tab, setTitle }: TabViewProps) {
  useEffect(() => { if (tab.title) setTitle(tab.title) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once; the Stage already shows the title it was opened with
  return (
    <div className="wb-item web">
      <div className="web-stage">{createElement('webview', { partition: DL_PARTITION, src: viewUrl(tab.ref, tab.title || 'file'), className: 'web-view' })}</div>
    </div>
  )
}
