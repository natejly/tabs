import type { AppRow } from '@boathouse/protocol'
import { OutboxCard } from './entries/OutboxCard'
import { MessagesView } from '../plugins/imessage/MessagesView'
import { mockImsgMessages, mockImsgThreads } from '../lib/mock'
import { renderers } from '../plugins/imessage/widgets'
import { WidgetFrame } from '../widgets/WidgetFrame'

const plugin = { id: 'imessage', name: 'Messages' } as AppRow
const card = (type: string, data: unknown, fallback: string) => (
  <WidgetFrame entry={{ entryId: type, createdAt: Date.now(), body: { type, data, fallback, state: 'active' } }} renderers={renderers} post={async () => {}} />
)

/** Dev-only: `#mock-imessage-<threads|thread|permissions>[-ok]` shows the iMessage UI from fixtures, for the screenshot hook. */
export function ImsgGallery({ hash }: { hash: string }) {
  const view = hash.replace('#mock-imessage-', '').replace(/-ok$/, '')
  return (
    <div className="page" style={{ maxWidth: 420, margin: '0 auto' }}>
      {view === 'threads' && card('imessage.threads', { threads: mockImsgThreads }, 'Recent texts')}
      {view === 'thread' && (
        <>
          {card('imessage.thread', { thread: mockImsgThreads[0], messages: mockImsgMessages }, 'Texts with Sam Rivera')}
          <OutboxCard o={{ kind: 'outbox', id: 'o1', pluginId: 'imessage', summary: 'Text to Sam Rivera: "No problem, see you there"', dueAt: Date.now() + 74_000, status: 'held' }} />
        </>
      )}
      {view === 'permissions' && <MessagesView plugin={plugin} />}
    </div>
  )
}
