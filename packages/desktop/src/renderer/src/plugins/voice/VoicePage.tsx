import { Placed } from '../../components/PluginSurfaces'
import { useDesktopPlugins } from '../../lib/useDesktopPlugins'
import { EmptyState } from '../../ui'

/** The Voice page: voice, dictation, instant commands and the notch, each only while its plugin is on. */
export function VoicePage({ devMode }: { devMode: boolean }) {
  const places = ['voice', 'notch', ...(devMode ? ['voice-advanced'] : [])]
  const any = useDesktopPlugins().settings.some((s) => places.includes(s.place))
  if (!any) return <EmptyState title="Voice is off" desc="Turn Voice, Dictate anywhere or the Notch on in Apps." />
  return (
    <>
      <Placed title="Voice" place="voice" />
      <Placed title="Notch" place="notch" />
      {devMode && <Placed title="Voice engines" place="voice-advanced" />}
    </>
  )
}
