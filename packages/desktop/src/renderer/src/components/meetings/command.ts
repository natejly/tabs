import { api } from '../../api'
import { meetingCommand } from '../../lib/commands'
import { clientPlatform } from '../../lib/meetings/captureSlot'
import { recorder } from '../../lib/meetings/recorder'
import type { PanelItem } from '../../lib/panel'

/** `/meeting` from the composer. The owner's UI only; no Bot tool starts a recording. */
export async function runMeetingCommand(args: string, agentId: string, notify: (m: string) => void, openBeside: (i: PanelItem, agentId?: string) => void): Promise<void> {
  const s = recorder.getSnapshot()
  const setup = s.phase === 'idle' ? await api.meetingsSetup(clientPlatform()).catch(() => null) : null
  const a = meetingCommand(args, { recording: s.phase !== 'idle', transcriberReady: setup ? setup.transcriber.ready : null, hint: setup?.transcriber.hint })
  if (a.kind === 'start') recorder.openDialog({ agentId, title: a.title })
  else if (a.kind === 'stop') await recorder.stop()
  else if (a.kind === 'show' && s.meeting) openBeside({ type: 'meeting', id: s.meeting.id, title: s.meeting.title }, s.meeting.agentId)
  else if (a.kind === 'hint') notify(a.text)
}
