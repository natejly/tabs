import { registerLiveTool } from '../../lib/liveTools'
import { LiveUiCard } from './UiCard'

registerLiveTool('ui_render', (input) => <LiveUiCard input={input} />)
