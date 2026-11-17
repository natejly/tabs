import { ChromeImportSheet } from '../../plugins/chromeimport/ChromeImportSheet'

/** Step 3: the Chrome import sheet inline. Skip for now and Continue both move on; the sheet itself reads nothing until Import is pressed. */
export function BringBrowser({ onNext }: { onNext(): void }) {
  if (!window.desktop?.chromeOwner) {
    return (
      <div className="setup-col" style={{ width: 480 }}>
        <div className="setup-title"><h1>Bring your browser</h1><p>Importing your Chrome sign-ins needs the Boathouse desktop app.</p></div>
        <div className="setup-nav"><span /><button type="button" className="setup-primary" onClick={onNext}>Continue</button></div>
      </div>
    )
  }
  return <ChromeImportSheet inline onClose={onNext} />
}
