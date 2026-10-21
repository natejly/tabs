import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ApprovalGallery } from './components/ApprovalGallery'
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
  if (hash.startsWith('#approvals')) return <ApprovalGallery />
  return hash === '#rowers' ? <RowerGallery /> : <App />
}

createRoot(document.getElementById('root')!).render(<Root />)
