import { useEffect, useState } from 'react'
import notices from '../../../../../../THIRD_PARTY_NOTICES.md?raw'
import { parseNotices } from '../lib/notices'
import { Sec } from './common'
import { SettingRow } from './settingRow'

const NOTICES = parseNotices(notices)

/** Settings > About: the app version and the open source licenses (THIRD_PARTY_NOTICES.md, bundled). No manual update check: the packaged app checks for updates by itself at launch. */
export function AboutPage() {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => { window.desktop.appVersion?.().then(setVersion).catch(() => {}) }, [])
  return (
    <>
    <Sec title="App">
      <SettingRow setting="about.version" label="Version">
        <span className="set-value">{version ?? 'Unknown'}</span>
      </SettingRow>
    </Sec>
    <Sec title="Legal">
      <SettingRow setting="about.licenses" label="Open source licenses" desc="Third-party code and design Tabs builds on." block>
        <div className="notices">
          {NOTICES.map((n) => (
            <details key={n.name}>
              <summary>{n.name}</summary>
              <pre>{n.body}</pre>
            </details>
          ))}
        </div>
      </SettingRow>
    </Sec>
    </>
  )
}
