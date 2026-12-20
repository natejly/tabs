import { useState } from 'react'
import { Button, MenuTrigger } from '../ui'
import { EDITORS, getEditor, openIn, setEditor } from '../lib/editorPref'

/** "Open in <editor>" with a menu to pick the editor; the pick is remembered and used for the next open and for file links in replies. */
export function OpenInEditor({ file, line }: { file: string; line?: number }) {
  const [cur, setCur] = useState(getEditor)
  const label = EDITORS.find((e) => e.id === cur)?.label ?? 'editor'
  return (
    <span className="open-in-editor">
      <Button size="sm" variant="ghost" icon="code" onClick={() => void openIn(file, line ? { line } : undefined)}>Open in {label}</Button>
      <MenuTrigger label="Choose editor" items={EDITORS.map((e) => ({ label: e.label, checked: e.id === cur, onSelect: () => { setEditor(e.id); setCur(e.id) } }))}>
        {(p) => <Button size="sm" variant="ghost" icon="chevron" aria-label="Choose editor" {...p} />}
      </MenuTrigger>
    </span>
  )
}
