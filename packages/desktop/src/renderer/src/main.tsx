import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ApprovalGallery } from './components/ApprovalGallery'
import { CalendarGallery } from './components/CalendarGallery'
import { ImsgGallery } from './components/ImsgGallery'
import { Overlay } from './components/overlay/Overlay'
import { QuickEntry } from './components/QuickEntry'
import { RowerGallery } from './components/RowerGallery'
import { BotIdGallery } from './components/BotIdGallery'
import { MarkGallery } from './components/MarkGallery'
import './styles.css'
import './motion.css'
import './widgets/widgets.css'
import './components/genui/genui.css'
import './components/genui/register'

if (window.desktop?.environment.platform === 'darwin') document.documentElement.classList.add('darwin')

/** `#rowers` / `#calendar` swap in dev galleries (reached only by the dev screenshot hook); `#mock-imessage-*` shows the iMessage UI from fixtures. */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  if (hash.startsWith('#approvals')) return <ApprovalGallery />
  if (hash.startsWith('#mock-imessage-')) return <ImsgGallery key={hash} hash={hash} />
  return hash === '#rowers' ? <RowerGallery /> : hash === '#calendar' ? <CalendarGallery /> : hash.startsWith('#botid') ? <BotIdGallery /> : hash === '#marks' ? <MarkGallery /> : <App />
}

/** `#/quick` is the floating quick-entry window: it never mounts App (no second SSE stream). */
const quick = location.hash === '#/quick'

/** `#/overlay` is the assist overlay window: same rule, no App. */
const overlay = location.hash === '#/overlay'

createRoot(document.getElementById('root')!).render(quick ? <QuickEntry /> : overlay ? <Overlay /> : <Root />)
