import type { DragEvent } from 'react'
import { errText } from '../api'
import { pickStartRepo } from '../components/NewTabCoding'
import { isRemoteServer } from '../plugins/claude-code/FolderBrowser'
import { codeApi } from '../plugins/claude-code/api'
import { requestCodeComposer } from './bus'

/** OS folders dropped on the sidebar open as projects (T3 SidebarFolderDrop): several at once, the last one left open in the start box. Needs the server on this computer, where the path means something. */
const hasFiles = (e: DragEvent): boolean => e.dataTransfer.types.includes('Files')
export function sidebarFolderDrop(opts: { botId?: string; open(botId: string): void; say(m: string): void }) {
  return {
    onDragOver: (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' } },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      const dirs = Array.from(e.dataTransfer.items).flatMap((it) => { const f = it.getAsFile(); const d = f && it.webkitGetAsEntry?.()?.isDirectory ? window.desktop?.pathForFile?.(f) : ''; return d ? [d] : [] })
      if (!dirs.length) return
      void (async () => {
        try {
          if (await isRemoteServer()) return opts.say('Folders can only be dropped when the server runs on this computer')
          let id = ''
          for (const d of dirs) id = (await codeApi.addRepo(d)).repoId
          if (opts.botId) { pickStartRepo(id); opts.open(opts.botId); requestCodeComposer(opts.botId) }
          opts.say(dirs.length === 1 ? 'Project added' : `${dirs.length} projects added`)
        } catch (x) { opts.say(errText(x)) }
      })()
    },
  }
}
