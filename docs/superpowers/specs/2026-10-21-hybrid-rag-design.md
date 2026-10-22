# Hybrid RAG for document context

Status: design, 2026-10-21. Branch `hybrid-rag` off `build`.

## Why

A Bot's files, memory and meeting transcripts are searched today by exact string: `file_search` shells out to ripgrep (or a JS `includes` scan) in `plugins/files/search.ts`, `memory_recall` runs a regex over `mem_log` in `plugins/optmem`, and `ctx_search` uses a small in-memory BM25 over index titles. Nothing is embedded, so a question phrased differently from the document finds nothing, and the owner has to know the words that are in the file. The context index (`plugins/core/ctxindex.ts`) lists items but never pulls the relevant passage into the prompt.

The goal is retrieval that finds passages by meaning as well as by keyword, runs entirely on the Mac with EmbeddingGemma, keeps up with file edits in the background without draining the battery, and feeds the agent tools, the prompt and the meetings flow through one swappable slot.

## Part 1: Research

### 1a. Local EmbeddingGemma

**Models.**

| | EmbeddingGemma (Sept 2025) | EmbeddingGemma 2 (6 Oct 2026) |
|---|---|---|
| Params | 308M | 740M total; the text core alone is 270M (vision +170M, audio +300M, loaded only when used) |
| Base | Gemma 3 | Gemma 4 |
| Context | 2K tokens | 8K tokens |
| Output | 768-d, Matryoshka to 512 / 256 / 128 (truncate, then re-normalize) | same |
| MTEB multilingual v2 | 61.15 | 61.36 |
| MTEB code v1 | 68.76 | 78.68 |
| License | Gemma terms (gated on Hugging Face) | Apache 2.0 |
| Quantized text-only size | ~300 MB (Q8_0 GGUF), ~620 MB in Ollama (f16) | 310 MB (Q8_0 GGUF, `ggml-org/embeddinggemma-2-GGUF`), 558 MB bf16 |

Google's own numbers for truncation on EmbeddingGemma 2: 256-d keeps most text/code quality (MTEB multilingual 61.36 to 60.41); 128-d keeps about 90% for text/code. Storage per chunk at 256-d float32 is 1 KB, so 50k chunks is 50 MB.

**Task prompts** (identical in both generations; the model is trained with them and quality drops without them):

- query: `task: search result | query: {text}`
- document: `title: {title | "none"} | text: {text}` (a real title helps; we pass the file path or heading)
- code query: `task: code retrieval | query: {text}`; code document: `title: {filename} | text: {code}`
- others: `task: question answering | query:`, `task: fact checking | query:`, `task: classification | query:`, `task: clustering | query:`, `task: sentence similarity | query:`

Precision: fp16 activations break EmbeddingGemma (NaN or degraded vectors with no error). Use bf16, f32 or Q8_0 weights; the ONNX build supports fp32 / q8 / q4 only.

**Runtimes for Node on Apple Silicon.** What was found on this Mac (M2 Pro, 16 GB, macOS 25.6, Node 20.16):

| Runtime | State on this Mac | Metal | Packaging into the app | Notes |
|---|---|---|---|---|
| Ollama (`/api/embed`) | 0.20.7 installed. Pulls `embeddinggemma:300m`; **refuses `embeddinggemma-2:*` (412: needs a newer Ollama, ≥ 0.40.4)** | yes | none (external daemon the owner installs) | Simplest HTTP API, batching, `dimensions` param. Depends on the owner keeping Ollama up to date. |
| llama.cpp `llama-server --embeddings` | brew 0.5.0 (build 11146) at `/opt/homebrew/bin` **fails on EmbeddingGemma 2** ("unknown model architecture: gemma-embedding2"); release b11799 (2026-10-21, 16 MB tarball) loads it: 768-d output, ~284 MB RSS idle, Metal. `-hf ggml-org/embeddinggemma-2-GGUF:Q8_0` downloads 310 MB (24 s here) into the Hugging Face hub cache (`~/.cache/huggingface/hub`), not `~/Library/Caches` | yes | one Mach-O helper plus its `libggml*.dylib` siblings in `Resources/bin` (the `.stage/bin` hook already exists for signed helpers) | OpenAI-shaped `/v1/embeddings`, batches, also serves `/v1/rerank` for a reranker GGUF. Runs out of process, so it can be `nice`d and killed. |
| node-llama-cpp 3.22 | npm install builds or downloads a prebuilt binary | yes | a second native module next to better-sqlite3; must match Electron's ABI in the packaged app | In-process, no port, but adds ~100 MB of binaries and a build step to the server package. |
| transformers.js 4.3 + onnxruntime-node | `onnx-community/embeddinggemma-300m-ONNX` q8 exists; no ONNX build of EmbeddingGemma 2 was found | **no** in Node (WebGPU is browser-only; the Core ML execution provider is not exposed by onnxruntime-node's prebuilt) | pure npm, but ~350 MB model in the app data dir | CPU only on Node: fine for queries, slow for bulk. |
| MLX (Python) | not installed; `mlx-embeddings` lists no Gemma support; the only MLX conversion found is a third-party gated repo | yes | a Python runtime: no | Not viable for a packaged Node app. |

**Benchmarks on this Mac.** See the table in [Appendix A](#appendix-a-benchmark-results) (measured by the benchmark script in the job scratch dir; numbers copied here once the run finished). The decision they drive is the runtime for the default provider, the vector dimension and whether bulk indexing needs the GPU at all.

### 1b. Storage

The server already uses one SQLite file (`server.db`, better-sqlite3 11.10, SQLite 3.49.2, WAL). FTS5 with `tokenize='porter unicode61'` and `bm25()` works in the bundled build (checked). Plugins own raw tables through the manifest `schema` hook, so the retrieval tables live beside `mem_log` and `meetings` with no core change.

Vector options:

- **sqlite-vec 0.1.9 (`vec0`)**: KNN with `partition key` columns (shards the index per owner), metadata columns usable in `WHERE`, auxiliary columns, float/int8/bit vectors. Loaded with `db.loadExtension(sqliteVec.getLoadablePath())`; ships as a per-platform npm binary (`sqlite-vec-darwin-arm64`), so the packaged app must stage and sign one more dylib.
- **Brute force in JS**: vectors as a `BLOB` column, loaded once per owner into a `Float32Array`, dot product per query. At 256-d, 20k chunks is 5M multiply-adds per query, single-digit milliseconds. No native dependency, trivially filterable, exact results.
- Not considered further: LanceDB / Qdrant / Chroma (another process or a large native binding for a few tens of thousands of vectors); Postgres pgvector (no Postgres here).

Decision: FTS5 for keyword, **brute force over a BLOB column for vectors** (the benchmark in Appendix A compares it with sqlite-vec at 20k vectors; sqlite-vec stays as the documented upgrade path when an owner's corpus passes ~200k chunks). Rationale: the cap today is 500 files per Bot, chunks are capped per file, and a second native module costs more in packaging and signing than it saves in milliseconds.

### 1c. Hybrid ranking, chunking, metadata

**Fusion.** BM25 (FTS5, top 50) and cosine (top 50) are merged with reciprocal rank fusion, `score = Σ 1/(60 + rank)`, then de-duplicated per chunk and capped per file (3 hits per file by default, like today's `PER_FILE`). RRF needs no score calibration between the two lists, which matters because BM25 scores are unbounded and cosine sits in a narrow band. Exact-phrase queries still win through BM25's phrase match, so the keyword path never regresses.

**Reranker (optional, off by default).** A cross-encoder over the fused top 20: llama-server's `/v1/rerank` with `--reranking` and a GGUF such as `ggml-org/Qwen3-Reranker-0.6B-Q8_0-GGUF` (640 MB) or `bge-reranker-v2-m3` Q8 (570 MB). It roughly doubles the memory of the local engine and adds ~100 ms per query, so it is a Tweaker toggle that only turns on when the model file is present. The interface is a seam (`rerank?(q, hits)`), implemented for llama-server only.

**Chunking** (target 1,200 characters ≈ 300 tokens, hard cap 2,000 characters, one unit of overlap; every chunk carries the file path as its `title` and a `meta` JSON for citations):

| Kind | Split | `meta` |
|---|---|---|
| Markdown / txt | heading sections (`#`..`####`), then paragraphs packed to the target; the heading path is prepended to the chunk text as context | `line` (first line of the chunk), `heading` |
| PDF (extracted text) | the existing `--- page N ---` markers, then paragraphs | `page`, `line` |
| DOCX (extracted text) | blank-line paragraphs (mammoth already emits headings and list items as paragraphs) | `line` |
| XLSX / CSV | per sheet (`## Sheet` markers from the extractor); row packs of 20 with the header row repeated at the top of every chunk | `sheet`, `line` |
| Code (`CODE_EXT`) | windows of up to 60 lines, cut at blank lines or at a line that starts a top-level definition; the filename is the title | `line` |
| Meeting transcript | windows of ~2 minutes of merged `[mm:ss] Me|Them:` lines, cut at the cap | `t0` (ms), `meetingId` |
| Memory line | one chunk per line, never split | `idx`, `scope` |
| JSON | treated as text (line windows) | `line` |

**Metadata and filters.** Every document has `owner` (Bot id, crew id or `owner` for shared memory), `kind` (`file` / `memory` / `meeting`), `ref` (file id, memory key, meeting id), `source` (taint, as files already record) and `updatedAt`. Search takes `owners[]`, optional `kinds[]`, optional `folder` prefix (files) and optional `ref` (one meeting), applied in SQL before fusion so a Bot never sees another Bot's chunks.

### 1d. Indexing

- **Change detection.** The files plugin already publishes `canvas` `{type:'updated'|'deleted', id}` on the hub for every file change it sees (uploads, tool edits, the fs.watch reconcile in `disk.ts`). The retrieval plugin subscribes to the hub and queues the file id. Memory lines and meeting segments have no events, so they are swept: memory after each turn of that Bot (`turnEnd`), meetings on a 30 s timer while one is recording and once when it ends. A full sweep at boot and every hour catches anything missed.
- **Content hashing.** `rag_docs.hash = sha256(path + text)`; an unchanged hash is a no-op. Chunks are hashed too (`sha256(title + text)`), so an edit at the end of a file re-embeds only the changed chunks; identical chunks keep their vector.
- **Queue.** One in-process consumer, newest document first, batches of 16 chunks per embed call, `setTimeout(0)` between batches so the event loop stays responsive, and the engine process started with `nice -n 10`. Query-time embeds bypass the queue. Failed documents retry with backoff (1, 5, 30 min) and are skipped after three failures until their hash changes.
- **Power-aware.** `pmset -g batt` is read every 60 s (macOS only; elsewhere assume mains). On battery, only *incremental* work runs (a document the owner just edited, at most 10 per minute); a backlog over 50 documents waits for AC power. Under 20% battery, indexing pauses entirely; queries still embed. The state is visible: the plugin status hint reads "Paused on battery (412 queued)".
- **Privacy.** Default provider runs llama-server bound to `127.0.0.1` on a random port; the model comes from the llama.cpp cache (downloaded once by `-hf`). All chunks, vectors and the FTS index live in `server.db`. The remote provider is a separate, explicitly chosen engine labelled "sends file text to Fireworks"; nothing goes to it unless the owner picks it in Settings › Plugins. The hub, tools and prompt never carry vectors.
- **Hidden and trash folders.** The index is built from what `files(ctx).list()` returns, and the disk store already excludes `.history`, `.trash`, dotfiles and its own temp files from its entries and its watcher, so they are excluded by construction. Images and `kind: 'other'` binaries have no text and are skipped. Files over the 1 MB text cap are indexed up to the cap (the same text the Bot can read).

### 1e. Integration

- **Slot.** A new server-side, app-wide slot `retrieval` (one index, one embedder; a per-Bot override would mean per-Bot vector spaces). Providers: `local` (llama-server + EmbeddingGemma 2 270M Q8_0, default), `fireworks` (Qwen3-Embedding-8B serverless, `dimensions: 256`, `normalize: true`, $0.10 per million tokens), `keyword` (FTS5 only, no embedder, always ready). The store, chunkers and fusion are shared; a provider only supplies `embed()` (or none). A contract test `retrievalContract` in `slots.contract.ts` runs against all three (the `local` one with a fake embedder in unit tests and the real engine when present).
- **Agent tools.** `file_search` becomes hybrid when the slot is ready (hits keep the `[n] path:line: text (id …)` shape the model and the UI already know), and falls back to today's ripgrep path when the slot is not ready or when `exact: true` is passed. `memory_recall` sends a plain query through the slot (kind `memory`, owner filter per scope) and keeps the regex path for queries that contain regex metacharacters or when the slot is not ready. A new `meeting_search {q, id?}` searches transcripts (untrusted: taints the turn).
- **Automatic context with citations.** A new generic manifest hook `notes?(ctx, agent, m: { text }, turn)` lets any plugin add a block to the owner's message head next to `<viewing>` and `<notice>` (it must stay out of the system prompt so the cached prefix is untouched). The retrieval plugin returns `<excerpts>` with up to 5 chunks (≤ 1,500 tokens, cosine ≥ 0.45 or an exact BM25 hit) as `[n] path:line (file id)` + text, and manifest items `{how:'injected', kind:'file', plugin:'retrieval'}`. The guide tells the Bot to cite `[n]`. The chat renders a "Sources" row of chips under the reply from `turn.manifest` (retrieval items only), each opening the file beside the chat. A Tweaker › Context toggle `retrieveExcerpts` (default on) turns it off per Bot.
- **Meetings live Q&A.** While a meeting records, its segments are chunked every 30 s, so `meeting_search` and the `<excerpts>` block answer "what did they say about pricing?" from the live transcript and from the owner's files in the same turn.
- **Remote embedder.** `fireworks` provider through the existing key store (`resolveKey(ctx, 'fireworks')`); status `needs_connection` without a key. Checked live from this Mac: `fireworks/qwen3-embedding-8b` with `dimensions: 256, normalize: true` returns 256-d vectors; 2.4 s cold, 113 ms warm for two strings. Switching providers invalidates every vector (different spaces): the store records `embedder` per document and re-queues everything whose embedder differs.
- **Eval.** `packages/server/src/eval/rag.ts` plants a corpus (markdown, code, a CSV table, a transcript, memory lines) with 40 questions, half with keyword overlap and half paraphrased with no shared content word, and reports recall@1 / recall@5 and median latency for `keyword`, `hybrid` and `hybrid+rerank`. CI runs it with a deterministic fake embedder (a word-vector model with a small synonym table, enough to prove the plumbing); `BOATHOUSE_EVAL_LOCAL=1` runs the real engine and prints the table. `pnpm --filter @grokbot/server eval:rag`.

### Recommendation

- Default engine: **EmbeddingGemma 2, 270M text core, Q8_0 GGUF, served by llama-server out of process**, 256-d Matryoshka vectors. It is Apache 2.0 (no gated download), 310 MB, has an 8K context so a whole chunk and its heading path always fit, and the same helper binary serves an optional reranker. The original 300M is not worth a second engine: the newer model is the same size on disk and scores higher.
- Ollama is not a provider in v1: the installed 0.20.7 cannot run EmbeddingGemma 2, and an engine the app does not control is a support burden. It stays an easy addition (HTTP, ~60 lines) if owners ask.
- transformers.js stays the fallback plan for machines without llama-server; not built now.
- Keyword stays as its own provider so retrieval always works, even with no model downloaded.

## Part 2: Design

### Goals

1. `retrieval` slot (protocol `SLOT_IDS`, server `SLOTS`, `SlotImpl`), interface:

   ```ts
   export interface RagDoc { id: string; owner: string; kind: 'file' | 'memory' | 'meeting'; ref: string; title: string; text: string; source?: string; updatedAt: number; chunker?: ChunkKind }
   export interface RagHit { docId: string; owner: string; kind: string; ref: string; title: string; chunk: string; meta: Record<string, unknown>; score: number; source?: string }
   export interface Retrieval {
     mode: 'hybrid' | 'keyword'
     /** Queue (or re-queue) a document; a same-hash document is a no-op. */
     upsert(doc: RagDoc): void
     remove(docId: string): void
     removeOwner(owner: string): void
     search(q: string, o: { owners: string[]; kinds?: RagDoc['kind'][]; ref?: string; folder?: string; k?: number; signal?: AbortSignal }): Promise<RagHit[]>
     /** Wait until the queue is empty (tests, eval). */
     idle(): Promise<void>
     stats(): { docs: number; chunks: number; queued: number; paused?: string; embedder?: string }
   }
   ```

2. Plugin `plugins/retrieval/` (hidden, `defaultEnabled: true`, `provides` the three engines, `consumes: ['retrieval']` is declared by `files`, `memory` and `meetings` so their hybrid paths disable cleanly). Files: `index.ts` (manifest, hub subscription, sweeps, status), `store.ts` (schema, FTS5, vectors, fusion), `chunk.ts` (per-kind chunkers), `queue.ts` (background queue, power state), `llama.ts` (spawn llama-server, health, `/v1/embeddings`, `/v1/rerank`), `fireworks.ts` (remote embed), `power.ts` (`pmset` parsing), `notes.ts` (the `<excerpts>` block), `tools.ts` (`meeting_search`).

   Schema (owned by the plugin):

   ```sql
   CREATE TABLE IF NOT EXISTS rag_docs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, title TEXT NOT NULL, hash TEXT NOT NULL, embedder TEXT, source TEXT, updated_at INTEGER NOT NULL, state TEXT NOT NULL, fails INTEGER NOT NULL DEFAULT 0, next_at INTEGER);
   CREATE INDEX IF NOT EXISTS rag_docs_owner ON rag_docs(owner, kind);
   CREATE TABLE IF NOT EXISTS rag_chunks(id TEXT PRIMARY KEY, doc_id TEXT NOT NULL, n INTEGER NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL, hash TEXT NOT NULL, vec BLOB);
   CREATE INDEX IF NOT EXISTS rag_chunks_doc ON rag_chunks(doc_id, n);
   CREATE VIRTUAL TABLE IF NOT EXISTS rag_fts USING fts5(chunk_id UNINDEXED, doc_id UNINDEXED, text, tokenize='porter unicode61');
   ```

3. Core changes, all generic: `SLOT_IDS` gets `retrieval`; `PluginManifest.notes` hook and its call site in `runTurn` (owner-started turns only); `ContextSettings.retrieveExcerpts: boolean`; the chat's "Sources" row reads `turn.manifest`. No feature names in `http.ts`, `db.ts`, `prompt.ts`, `loop.ts` beyond the generic hook.

4. Consumers: `files/search.ts` gains `searchHybrid` and the fallback; `memory/index.ts` routes plain queries through the slot; `meetings` gets `meeting_search` and the live sweep; `optmem` is untouched.

5. Settings: the engine shows up in Settings › Plugins › Engines automatically (data-driven from `/api/capabilities`). The plugin's status hint carries index state ("Indexing 23 of 140", "Paused on battery", "Needs llama-server: brew install llama.cpp"). `GET /api/retrieval/status` returns `stats()` for the Context page line.

### Non-goals

Image or audio embeddings (EmbeddingGemma 2 can, the app has no use yet), embedding past chats or tool outputs, ANN indexes, a model download UI (llama-server fetches its GGUF on first start), Windows/Linux power detection, per-Bot embedders, and a reranker other than through llama-server.

### Constraints

- Everything outside the generic hooks lives in `plugins/retrieval/`.
- No new native module. The only new runtime dependency is the `llama-server` binary (brew in dev, `Resources/bin` in the packaged app: a follow-up to `scripts/package.mjs`, noted as a gap in this branch).
- Tests use a fake embedder (`FakeEmbedder`: deterministic bag-of-words vectors) so they need no model; integration with the real engine is opt-in by env var.
- Typecheck plus the relevant test files, one at a time, plus the eval. Commit on `hybrid-rag`, no push.

### Build plan (sonnet workers, in order)

1. **Protocol + slot + store + chunkers + contract test.** `SLOT_IDS`, `SLOTS`, `Retrieval` types, `store.ts` with FTS5 + BLOB vectors + RRF, `chunk.ts`, `FakeEmbedder`, `retrievalContract`, unit tests for chunkers and fusion.
2. **Engines + queue + power + plugin manifest.** `llama.ts`, `fireworks.ts`, `queue.ts`, `power.ts`, `index.ts` with hub subscription and sweeps; status hints; `/api/retrieval/status`.
3. **Consumers.** `file_search` hybrid + fallback, `memory_recall` hybrid + regex fallback, `meeting_search` + live sweep; the `notes` hook, `<excerpts>` block, manifest items, guide text.
4. **Desktop.** "Sources" chips under replies; Tweaker › Context toggle.
5. **Eval.** `eval/rag.ts`, `rag.eval.test.ts`, `eval:rag` script; run with the fake and (when the engine is up) the real model; record the table in this spec.

### Open questions for the owner

- Should the packaged app bundle `llama-server` (≈ 15 MB helper, signed) or ask owners to `brew install llama.cpp`? This branch assumes the brew binary and leaves bundling to the packaging follow-up.
- Is a 20% battery floor and "bulk only on AC" the right default, or should bulk indexing be allowed on battery above 50%?

## Appendix A: benchmark results

(Filled from the benchmark run on this Mac; see the job's `bench/results.md` for raw numbers and scripts.)
