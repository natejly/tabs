import { safeStorage } from 'electron'
import { makeSealer, type Sealer } from './sealLogic'

export const sealer: Sealer = makeSealer(safeStorage)
