import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { BlobGallery } from './components/BlobGallery'
import './styles.css'

/** `#blobs` swaps in the avatar gallery (reached only by the dev screenshot hook). */
function Root() {
  const [hash, setHash] = useState(location.hash)
  useEffect(() => {
    const f = () => setHash(location.hash)
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return hash === '#blobs' ? <BlobGallery /> : <App />
}

createRoot(document.getElementById('root')!).render(<Root />)
