import { useApp } from '../context'

/** Settings > Plugins. The plugin manager lands here later; for now it points at the Apps page. */
export function SettingsPluginsPage() {
  const { navigate } = useApp()
  return (
    <section className="sec" aria-label="Plugins">
      <h2 className="sec-title">Plugins</h2>
      <p className="muted">Connections, MCP servers, skills and per-tool permissions live on the Apps page.</p>
      <div><button className="btn" onClick={() => navigate('apps')}>Open Apps</button></div>
    </section>
  )
}
