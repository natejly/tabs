import type { PluginManifest } from './plugins/types.js'
import { FakeEmbedder } from './plugins/retrieval/fake.js'
import { RAG_SCHEMA, RagStore } from './plugins/retrieval/store.js'
import type { RagDoc, Retrieval } from './slots.js'

/** A retrieval provider over a RagStore with the fake embedder, for tests of the tool consumers. `calls` records every search. */
export function ragPlugin(calls: { q: string; owners: string[]; kinds?: string[] }[] = []): PluginManifest {
  return {
    id: 'ragtest', name: 'Rag test', icon: 'search', version: '1.0.0', description: 'Test retrieval', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false,
    provides: [{
      slot: 'retrieval', id: 'test', label: 'test',
      impl: (ctx): Retrieval => {
        for (const sql of RAG_SCHEMA) ctx.db.exec(sql)
        const store = new RagStore(ctx.db, new FakeEmbedder())
        return {
          mode: 'hybrid',
          upsert: (d: RagDoc) => store.upsert(d),
          remove: (id) => store.remove(id),
          removeOwner: (o) => store.removeOwner(o),
          search: (q, o) => (calls.push({ q, owners: o.owners, ...(o.kinds ? { kinds: o.kinds } : {}) }), store.search(q, o)),
          async idle() { while ((await store.embedPending(16)) > 0); },
          stats: () => store.stats(),
        }
      },
    }],
  }
}
