import type { EntryBody, Presentation } from '@boathouse/protocol'
import { ApprovalCardView } from './entries/ApprovalCardView'
import './entries/approval-fidelity.css'

type A = Extract<EntryBody, { kind: 'approval' }>
const card = (i: number, surface: A['surface'], p: Presentation | undefined, extra: Partial<A> = {}): A => ({
  kind: 'approval', approvalId: `mock-${i}`, toolUseId: `t${i}`, surface, title: p?.title ?? 'Run a tool', summary: 'Run a tool', detail: '', status: 'pending', ...extra, ...(p ? { presentation: p } : {}),
})

const CARDS: A[] = [
  card(1, 'writes', { title: 'Archive 3 emails?', items: [
    { icon: 'mail', primary: 'Your invoice for September', secondary: 'billing@acme.example', meta: 'Oct 3' },
    { icon: 'mail', primary: 'Re: Lunch on Thursday?', secondary: 'Dana Whitfield', meta: 'Oct 2' },
    { icon: 'mail', primary: '<b>x</b><img src=x onerror=alert(1)>', secondary: 'newsletter@shop.example', meta: 'Sep 30' },
  ] }),
  card(2, 'writes', { title: 'Add a calendar event?', summary: 'Goes on your Work calendar.', items: [{ icon: 'calendar', primary: 'Design review', secondary: 'Thu Oct 23, 2:00 to 3:00 PM', meta: 'Work' }, { icon: 'user', primary: 'dana@example.com' }, { icon: 'user', primary: 'sam@example.com' }] }),
  card(3, 'host_write', { title: 'Edit a file?', items: [{ icon: 'file', primary: 'notes/plan.md', secondary: '/Users/you/Documents' }], fields: [{ label: 'Change', value: '@@ plan.md\n  # Plan\n- Ship on Friday\n+ Ship on Monday\n+ Add a review step\n  Owner: Sam' }, { label: 'Details', value: 'Overwrites 1 file, 2 lines changed.' }] }),
  card(4, 'host_shell', { title: 'Run a command on nates-computer?', summary: 'Deletes the build folder and rebuilds it.', fields: [{ label: 'Command', value: 'rm -rf build\nnpm install\nnpm run build' }], warning: 'This request was influenced by content the Bot read from the web. Check it carefully.' }, { detail: '{"command":"rm -rf build\\nnpm install"}' }),
  card(5, 'outbound', { title: 'Use Weather lookup?', fields: [{ label: 'City', value: 'Boston' }, { label: 'Units', value: 'metric' }, { label: 'Days', value: '5' }] }),
  card(6, 'writes', { title: 'Delete an event?', items: [{ icon: 'calendar', primary: 'Not found: evt_8f3a2c' }], warning: 'Could not look up the details, so only the id is shown.' }),
  card(7, 'host_shell', undefined, { title: 'Run a command', summary: 'git status', intent: 'Check which files have changed in the repo', detail: '{"command":"git status"}' }),
]

/** Dev-only (`#approvals-a`/`-b`): mock approval cards for the screenshot hook; `-dev` shows the Technical details disclosure. */
export function ApprovalGallery() {
  const dev = location.hash.includes('dev')
  const cards = location.hash.includes('-a') ? CARDS.slice(0, 3) : CARDS.slice(3)
  return <div className="approval-gallery">{cards.map((a) => <ApprovalCardView key={a.approvalId} approval={a} dev={dev} />)}</div>
}
