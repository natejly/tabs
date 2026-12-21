import { SettingRow } from '../../pages/settingRow'
import { MemoryMove } from '../../components/apps/AppDetail'
import { Sec, type SettingsBlock } from '../../pages/common'
import { t } from '../../../../shared/i18n'

// What a Bot remembers is on the Bot (its Memory tab); moving memories between Macs is Advanced.
export const settingsPages: Record<string, SettingsBlock> = {
  memory: {
    page: 'advanced',
    order: 3,
    Page: () => (
      <Sec title={t('Memory files')}>
        <SettingRow setting="apps.memory-io" label={t('Export and import memories')} desc={t('Save your memories to a file, or load them from one.')}><MemoryMove /></SettingRow>
      </Sec>
    ),
  },
}
