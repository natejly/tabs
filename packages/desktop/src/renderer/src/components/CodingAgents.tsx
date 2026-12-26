import { Sec } from '../pages/common'
import { PluginSettings } from './PluginSurfaces'
import { t } from '../../../shared/i18n'

/** The coding engines, one compact card each, then the extra sign-ins they can keep. */
export function CodingAgents() {
  return (
    <>
      <Sec title={t('Coding engine')}><div className="stack provider-routes"><PluginSettings place="coding-agents" /></div></Sec>
      <Sec title={t('Coding accounts')}><div className="stack provider-routes"><PluginSettings place="coding-accounts" /></div></Sec>
    </>
  )
}
