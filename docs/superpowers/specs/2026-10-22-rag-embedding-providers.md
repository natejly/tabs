# RAG embedding providers: Homebrew llama-server, OpenAI embeddings, one index per provider

Status: design and implementation, 2026-10-22. Extends `2026-10-21-hybrid-rag-design.md` and the `retrieval` slot from `2026-10-22-capability-slots-design.md`.

## Why

Local embedding needs a llama-server new enough for EmbeddingGemma 2, and the bundled copy can be older than the Homebrew one. A missing binary only said "brew install" in a log line, and a cloud option existed for Fireworks only. Separately, vectors lived on `rag_chunks` and docs carried an `embedder` stamp, so two store instances sharing the tables could stamp a doc for one embedder while another wrote the vectors.

## llama-server lookup

Order: `BOATHOUSE_LLAMA_SERVER`, `/opt/homebrew/bin/llama-server`, `/usr/local/bin/llama-server`, `llama-server` on PATH, then `${resourcesPath}/bin/llama-server`. The first that answers `--version` wins and its build number is kept. A hit is cached for the process. A miss is cached for 15 seconds, so `brew install llama.cpp` is picked up without a restart.

## Settings

When no binary is found the Document search "local" engine is `needs_connection` with a hint:

- Homebrew present (`/opt/homebrew/bin/brew` or `/usr/local/bin/brew`): run `brew install llama.cpp` in Terminal.
- No Homebrew: install Homebrew from https://brew.sh first, then the same command.

Settings › Engines shows the chosen engine's hint under its description. Switching Document search asks first (files are re-indexed, the old index is dropped). `GET /api/retrieval/status` adds `llama: { path, version }` when a binary is found. The existing too-old detection (`TOO_OLD`) is unchanged.

## Providers

| Id | Model | Where it runs | Notes |
|---|---|---|---|
| `local` (default) | EmbeddingGemma 2 270M Q8, 256-d | this computer | needs llama-server |
| `fireworks` | Qwen3 Embedding 8B, 256-d | Fireworks | key in Settings › Providers |
| `openai` | `text-embedding-3-small`, `dimensions: 256`, id `openai:text-embedding-3-small@256` | OpenAI | key in Settings › Providers; no query prefix; minSim 0.30, unmeasured |
| `keyword` | none | this computer | full-text only |

Privacy: file and memory text leaves the computer only when the owner picks Fireworks or OpenAI. Nothing falls back to a cloud provider; a missing key leaves docs queued and keyword search answers.

## One index per provider

Vectors live in `rag_vecs(chunk_id, embedder, vec, PRIMARY KEY(chunk_id, embedder))`. Doc, chunk and FTS rows are embedder independent.

- A store only reads or writes vectors while its engine is the chosen one. Semantic search reads vectors whose embedder is its own id. Upserts from any instance write no vectors for another embedder.
- A doc's `state` (`queued`, `indexed`, `failed`) always means "for the active embedder". An edit re-queues the doc; unchanged chunks keep their vectors.
- Switching the chosen engine runs `reembed()` on the new store: delete every other embedder's vectors, re-queue docs missing vectors for the new one (failed docs get a fresh start). Keyword search serves until the new index fills. In-flight batches of the retired engine are discarded.
- Migration: `rag_vecs` is created with `CREATE TABLE IF NOT EXISTS`; the old `rag_chunks.vec` column is left in place and ignored, so existing databases re-embed once on first start. `rag_docs.embedder` is no longer written.

## Tests

- `llama.test.ts`: lookup order, build number capture, miss re-probe after the TTL, hit kept, hint with and without Homebrew, local provision status.
- `openai.test.ts`: request shape, batches of 64, index ordering, no query prefix, missing key message.
- `switch.test.ts`: an inactive store never writes vectors, switching drops the other index and returns no hits from it, re-embeds, switching back; legacy databases re-embed.
