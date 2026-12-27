import type { Agent } from '@boathouse/protocol'
import { t } from '../../../../shared/i18n'
import type { MenuLeaf } from '../../ui'
import { openBotFile } from './open'

export const botMenu = (agent: Agent): MenuLeaf[] => [
  { label: t('Duplicate…'), icon: 'copy', onSelect: () => openBotFile({ kind: 'duplicate', agent }) },
  { label: t('Export to a file…'), icon: 'download', onSelect: () => openBotFile({ kind: 'export', agent }) },
]
