import type { TabViewProps } from '../lib/tabKinds'

/** Placeholder: the preview tab is filled in by the preview work (it re-registers the `preview` kind). */
export function PreviewTab({ tab }: TabViewProps) {
  return (
    <div className="wb-empty" role="status">
      <h2>{tab.title || tab.ref}</h2>
      <p>{tab.ref}</p>
      <p>Previews are coming to this tab.</p>
    </div>
  )
}
