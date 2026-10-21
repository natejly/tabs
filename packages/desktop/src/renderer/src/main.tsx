import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { QuickEntry } from './components/QuickEntry'
import { RowerGallery } from './components/RowerGallery'
import './styles.css'
import './widgets/widgets.css'

if (window.desktop?.environment.platform === 'darwin') document.documentElement.classList.add('darwin')

/** `#rowers` swaps in the avatar gallery (reached only by the dev screenshot hook). */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash === '#rowers' ? <RowerGallery /> : <App />
}

/** `#/quick` is the floating quick-entry window: it never mounts App (no second SSE stream). */
const quick = location.hash === '#/quick'

createRoot(document.getElementById('root')!).render(quick ? <QuickEntry /> : <Root />)
