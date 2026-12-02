// Chaos fixture: hammers the real DB layer until SIGKILLed. argv: dataRoot.
import { Coll, kvSet, openDb } from '../../db.js'
import { Hub } from '../../events.js'
import { Transcript } from '../../transcript.js'

const db = openDb(process.argv[2]!)
const tx = new Transcript(db, new Hub())
const approvals = new Coll<{ id: string; agentId: string; entryId: string; status: string }>(db, 'approvals')
console.log('ready')
for (let i = 0; ; i++) {
  tx.add('a', 's', { kind: 'notice', text: `n${i}` })
  kvSet(db, `k${i % 50}`, 'x'.repeat(2000 + (i % 7)))
  // The finish() shape: record + card written together; a reader must never see them disagree.
  db.transaction(() => {
    const e = tx.add('a', 's', { kind: 'approval', approvalId: `ap${i}`, toolUseId: 't', surface: 'box_shell', title: 't', summary: 's', detail: 'd', status: 'pending' } as never)
    approvals.put({ id: `ap${i}`, agentId: 'a', entryId: e.entryId, status: 'pending' })
  })()
  if (i % 3 === 0) {
    db.transaction(() => {
      const r = approvals.get(`ap${i}`)!
      approvals.put({ ...r, status: 'denied' })
      tx.update(r.entryId, { status: 'denied' } as never)
    })()
  }
}
