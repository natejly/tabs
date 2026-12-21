import type { Msg } from '@boathouse/protocol'
import { t } from '../../../shared/i18n'

/** A server or protocol message (display.ts Msg) in the owner's language: the English template is the catalog key. */
export const tMsg = (m: Msg): string => t(m.id, m.args)
