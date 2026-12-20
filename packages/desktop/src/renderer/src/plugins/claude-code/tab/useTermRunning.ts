import { usePoll } from '../../coding/hooks'
import { viewApi } from './viewApi'

/** Is a process running in any of the session's terminals? (T3's pulsing "Terminal process running"; the shells route is owner-only, so a phone sees none.) */
export const useTermRunning = (sessionId: string): boolean => !!usePoll(() => viewApi.shells(sessionId).catch(() => []), 5000, sessionId).data?.some((s) => s.live && s.running)
