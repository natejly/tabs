import { useSyncExternalStore } from 'react'
import { recorder, type RecState } from '../../lib/meetings/recorder'

export const useRecorder = (): RecState => useSyncExternalStore(recorder.subscribe, recorder.getSnapshot)
