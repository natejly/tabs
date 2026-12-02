import { useSyncExternalStore } from 'react'
import { recorder, type RecState } from './lib/recorder'

export const useRecorder = (): RecState => useSyncExternalStore(recorder.subscribe, recorder.getSnapshot)
