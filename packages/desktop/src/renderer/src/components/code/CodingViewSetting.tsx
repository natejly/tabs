import { useSyncExternalStore } from 'react'
import { codingView, setCodingView, subscribeCodingView, type CodeView } from '../../lib/code/view'
import { Field } from '../../ui'

/** General settings: Summary or Terminal for a coding session. Shown only while the coding plugin is on. */
export function CodingViewSetting() {
  const codeView = useSyncExternalStore(subscribeCodingView, codingView, () => 'summary' as const)
  return (
    <Field label="Coding session view">
      {(id) => (
        <select id={id} aria-label="Coding session view" value={codeView} onChange={(e) => { const v = e.target.value; if (v === 'summary' || v === 'terminal') setCodingView(v as CodeView) }}>
          <option value="summary">Summary</option>
          <option value="terminal">Terminal</option>
        </select>
      )}
    </Field>
  )
}
