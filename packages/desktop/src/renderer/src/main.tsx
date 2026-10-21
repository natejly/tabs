import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { RowerGallery } from './components/RowerGallery'
import { BotIdGallery } from './components/BotIdGallery'
import { MarkGallery } from './components/MarkGallery'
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
  return hash === '#rowers' ? <RowerGallery /> : hash.startsWith('#botid') ? <BotIdGallery /> : hash === '#marks' ? <MarkGallery /> : <App />
}

createRoot(document.getElementById('root')!).render(<Root />)
