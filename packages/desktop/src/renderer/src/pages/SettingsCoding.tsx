import { CodingAccounts, CodingAgents } from '../components/CodingAgents'
import { PluginSettings } from '../components/PluginSurfaces'
import { GroupRows, PageSections } from './blocks'
import { Sec, type PageProps } from './common'
import { CliUpdates } from './SettingsCliUpdates'
import { t } from '../../../shared/i18n'

/** Settings > Coding agents: which coding CLIs run, and who is signed in. How sessions behave, projects and git, and how code shows are pages of their own (`coding/…`), all of them plugins' blocks. */
export function CodingPage(props: PageProps) {
  return <PageSections page="coding" {...props} own={[
    { order: 10, node: <CodingAgents /> },
    { order: 20, node: <CodingAccounts /> },
    { order: 30, node: <CliUpdates /> },
    { order: 40, more: true, node: <Sec title={t('Engine setup')}><GroupRows page="coding" group="engine-setup" {...props} /><div className="stack provider-routes"><PluginSettings place="coding-more" /></div></Sec> },
  ]} />
}
