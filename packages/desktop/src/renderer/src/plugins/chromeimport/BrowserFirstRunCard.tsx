import { useState } from 'react'
import { ChromeImportSheet } from './ChromeImportSheet'
import { dismissFirstRun, firstRunDismissed, STAYS_LOCAL } from './ownerLib'
import { useOwnerData } from './OwnerImport'
import './chromeimport.css'

/**
 * "Use Boathouse as your browser": the empty Stage's card. Gone once something is imported or the owner picks Not now (kept in localStorage).
 * `onOpenFavorites` fires from the sheet's done state; PR A's Stage opens the Open box on the favorites.
 */
export function BrowserFirstRunCard({ onOpenFavorites }: { onOpenFavorites?(): void }) {
  const d = useOwnerData()
  const [gone, setGone] = useState(firstRunDismissed)
  const [sheet, setSheet] = useState(false)
  if (!d.available || (gone && !sheet) || (d.imported && !sheet)) return null
  return (
    <>
      {!sheet && (
        <section className="frc" aria-label="Use Boathouse as your browser">
          <h3 className="frc-title">Use Boathouse as your browser</h3>
          <p className="frc-sub">Bring your Chrome logins, passwords, bookmarks and history</p>
          <ul className="frc-list">
            <li><strong>Logins and passwords.</strong> You stay signed in. A password fills only when you click the key.</li>
            <li><strong>Bookmarks.</strong> Your favorites bar shows in the Open box.</li>
            <li><strong>History.</strong> The last 90 days, for address suggestions.</li>
          </ul>
          <p className="frc-note">{STAYS_LOCAL}</p>
          <div className="frc-act">
            <button type="button" className="btn sm primary" onClick={() => setSheet(true)}>Import from Chrome…</button>
            <button type="button" className="btn sm ghost" onClick={() => { dismissFirstRun(); setGone(true) }}>Not now</button>
          </div>
        </section>
      )}
      {sheet && <ChromeImportSheet onClose={() => { setSheet(false); d.reload() }} onOpenFavorites={onOpenFavorites} />}
    </>
  )
}
