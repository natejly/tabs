import { autonomyOfStep, type Autonomy, type PermissionStep } from '@boathouse/protocol'
import type { Rec } from './store.js'

/** A session the owner started from the New tab carries the mode they picked there: it reads in prompts.ts in place of the global level. */
export type ModeRec = Rec & { startMode?: PermissionStep }
export const modeLevel = (rec: Rec): Autonomy | undefined => { const m = (rec as ModeRec).startMode; return m ? autonomyOfStep(m) : undefined }
