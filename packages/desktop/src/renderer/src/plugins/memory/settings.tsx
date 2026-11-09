import { SettingRow } from '../../pages/settingRow'
import { MemoryMove } from '../../components/apps/AppDetail'
import { Sec, type SettingsBlock } from '../../pages/common'
import { SaveLongReplies } from '../../pages/SettingsAdvanced'
import { MemoryPage } from './SettingsMemory'

export const settingsPages: Record<string, SettingsBlock> = {
  memory: {
    page: 'memory',
    Page: () => (
      <>
        <MemoryPage />
        <Sec title="Files and backup">
          <SaveLongReplies />
          <SettingRow setting="apps.memory-io" label="Export and import memories" desc="JSON lines, to move memories between engines."><MemoryMove /></SettingRow>
        </Sec>
      </>
    ),
  },
}
