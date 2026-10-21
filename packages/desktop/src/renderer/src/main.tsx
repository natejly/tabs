import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { CalendarGallery } from './components/CalendarGallery'
import { RowerGallery } from './components/RowerGallery'
import './styles.css'
import './widgets/widgets.css'

if (window.desktop?.environment.platform === 'darwin') document.documentElement.classList.add('darwin')

/** `#rowers` / `#calendar` swap in dev galleries (reached only by the dev screenshot hook). */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash === '#rowers' ? <RowerGallery /> : hash === '#calendar' ? <CalendarGallery /> : <App />
}

createRoot(document.getElementById('root')!).render(<Root />)
