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

**Fusion.** BM25 (FTS5, top 50) and cosine (top 50, floored at the engine's `minSim`) are merged with a weighted sum of min-max-normalized scores: `0.7 · semantic + 0.3 · keyword`, plus 1.2 for an exact-phrase hit (above the 1.1 a non-phrase chunk can reach) and 0.1 when every content word of the query occurs in the chunk. Exact ids, phone numbers and quoted phrases therefore always come first, and a paraphrase ranks by meaning. Reciprocal rank fusion was the first design and was measured out: on the eval corpus it scored paraphrase recall@5 0.40 against 0.85 for the vector list alone, because RRF rewards presence in both lists and the keyword list for a paraphrase is noise (see Appendix B). Results are de-duplicated per chunk and capped at 3 hits per file (today's `PER_FILE`).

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
- **Eval.** `packages/server/src/eval/rag.ts` plants a corpus (markdown, code, a CSV table, a transcript, memory lines) with 40 questions, half with keyword overlap and half paraphrased with no shared content word, and reports recall@1 / recall@5 and median latency for `keyword`, `hybrid` and `hybrid+rerank`. CI runs it with a deterministic fake embedder (a word-vector model with a small synonym table, enough to prove the plumbing); `BOATHOUSE_EVAL_LOCAL=1` runs the real engine and prints the table. `pnpm --filter @boathouse/server eval:rag`.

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

2. Plugin `plugins/retrieval/` (hidden, `defaultEnabled: true`, `provides` the three engines). `files`, `memory` and `meetings` do **not** declare `consumes: ['retrieval']`: they must keep working with no engine, so each hybrid path catches `SlotError` and falls back. Files: `index.ts` (manifest, hub subscription, sweeps, status), `store.ts` (schema, FTS5, vectors, fusion), `chunk.ts` (per-kind chunkers), `queue.ts` (background queue, power state), `llama.ts` (spawn llama-server, health, `/v1/embeddings`, `/v1/rerank`), `fireworks.ts` (remote embed), `power.ts` (`pmset` parsing), `notes.ts` (the `<excerpts>` block). `meeting_search` and the live meeting sweep live in `plugins/meetings/rag.ts` (the meetings plugin pushes its own documents). `ragtest.ts` in the server root is the test double other plugins' tests register as a provider.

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

### As built (deviations from the plan above)

- A document whose embedding fails is retried after 1, 5 and 30 minutes and then marked `failed` until its hash changes; a batch failure is retried chunk by chunk so one bad chunk does not take its neighbours down.
- When the chosen engine is not ready (no `llama-server`, no Fireworks key) the queue reports `paused` and documents stay queued but keyword-searchable, instead of burning retries. The first use after the owner switches engines re-queues every document embedded by another engine (`RagStore.reembed()`).
- Excerpts never delay a turn: when the local engine is not `ready` the hook warms it up in the background and injects nothing; the search runs under a 1.5 s timeout. Citation numbers are per source file, so two chunks of one file share `[n]` and line up with the Sources chips.
- `RagHit` carries `sim` (cosine) and `kw` (keyword match); the semantic list drops candidates under the engine's `minSim` (0.60 local, 0.50 Fireworks, 0.20 fake) and automatic excerpts need `kw` or `sim ≥ minSim + 0.08`.
- The local engine stops after 15 minutes without an embed call and restarts on demand (about 1-2 s with the model cached).
- Test contexts default the slot to `keyword`, so no test spawns `llama-server`; the real engine runs only behind `BOATHOUSE_EVAL_LOCAL=1`.
- `SLOT_DEFAULTS.retrieval` is `local` (not `auto`: all three engines are always "available", and `auto` would demand a choice).

### Gaps left on this branch

- Packaging: `scripts/package.mjs` does not yet stage `llama-server` and its `libggml*.dylib` siblings into `Resources/bin`; a packaged app falls back to `brew install llama.cpp` (and the status hint says so). The brew bottle on this Mac (0.5.0, build 11146) is too old for EmbeddingGemma 2; release b11799 or newer is needed.
- Ollama is not an engine. transformers.js WebGPU works in Node and would be the no-binary fallback, not built.
- The reranker is wired (`LlamaReranker`, `BOATHOUSE_LLAMA_RERANKER`) but no eval row or setting exposes it yet.
- No `semantic-only` eval row and no chunk-locator metric; the eval scores document recall only.
- Only the local engine's cosine cutoff is calibrated; the Fireworks value is a guess.

### Open questions for the owner

- Should the packaged app bundle `llama-server` (≈ 15 MB helper, signed) or ask owners to `brew install llama.cpp`? This branch assumes the brew binary and leaves bundling to the packaging follow-up.
- Is a 20% battery floor and "bulk only on AC" the right default, or should bulk indexing be allowed on battery above 50%?

## Appendix A: benchmark results

Measured on this M2 Pro (16 GB) on 2026-10-21 while the machine was heavily loaded by other work (load average 40-85 on 10 cores), so treat the absolute numbers as pessimistic and use them for ordering. Corpus: 400 synthetic chunks of ~200 tokens, 35 queries of ~12 tokens, batches of 32, 5 warm-up calls, 30 timed single queries. "CPU s" is user+sys CPU time of the serving process during the batch phase, the available proxy for power (powermetrics needs sudo). EG1 = original EmbeddingGemma 300M, EG2 = EmbeddingGemma 2 270M text core, both Q8_0 unless noted.

| runtime | model | cold start s | query p50 ms | query p95 ms | chunks/s | peak RSS MB | CPU s / 400 chunks | accel |
|---|---|---|---|---|---|---|---|---|
| Ollama 0.20.7 | EG1 bf16 (621 MB) | 1.7 warm; ~350 on the very first load (Metal shader compile under load) | 625 | 1492 | 6.5 | 710 | 8.7 | Metal |
| llama-server b11799 | EG1 Q8_0 | 7.1 | 42 | 175 | 9.3 | 389 | 8.1 | Metal, mean pooling from GGUF |
| llama-server b11799 | EG2 Q8_0 | 6.5 | 46 | 171 | 24.6 | 399 (224 on a quieter instance) | 7.0 | Metal |
| node-llama-cpp 3.22 | EG1 Q8_0 | 28.8 | 36 | 80 | 10.0 (one at a time) | 465 | 4.4 | Metal |
| node-llama-cpp 3.22 | EG2 Q8_0 | not viable: bundled llama.cpp lacks the bf16 Metal kernel (`kernel_mul_mv_ext_bf16_f32_r1_3` not found); CPU mode means a from-source build | | | | | | |
| transformers.js 4.3 CPU | EG1 q8 ONNX | 15.4 | 943 | 5641 | 0.85 | 606 | 456 | CPU |
| transformers.js 4.3 CPU | EG2 q8 ONNX (`onnx-community/embeddinggemma-2-ONNX`) | 3.1 | 166 (10-call quick test) | | not run | 826 | | CPU |
| transformers.js WebGPU | EG1 q8 | 4.5 | 108 (quick test) | | not run | 344 | | works in Node 20 |
| transformers.js CoreML EP | EG1 q8 | 17 | 488 | | | 2849 | | output is NaN: unusable |
| MLX (mlx-embeddings 0.1.0, Python 3.12) | EG1 8-bit | 25.4 | 52 | 127 | 79.7 | 845 | 0.7 | Metal |
| MLX | EG2 8-bit | not viable: "Model type embedding_gemma2 not supported" | | | | | | |

Not run: EmbeddingGemma 2 740M (no text-only 740M weights exist; the GGUFs are 270M text plus an mmproj for images), Ollama with EG2 (0.20.7 refuses the tags and the GGUF), powermetrics.

Cross-checks (same five sentences, document prompt): EG2 llama-server Q8_0 vs transformers.js q8 agree (min cosine 0.9991). EG1 Ollama bf16 vs transformers.js agree (0.9952); Ollama vs MLX 8-bit 0.979. The ggml-org `embeddinggemma-300m-qat-q8_0` GGUF produces vectors orthogonal (cosine ~0) to the original model's, although internally consistent: never mix that file with other EG1 sources in one index. Not an issue for EG2, and the store records the embedder id per document anyway.

Matryoshka (60 docs, 30 paraphrased queries, easy): EG2 270M recall@1 / @5 = 1.00 / 1.00 at 768, 512 and 256 dims and 0.93 / 0.97 at 128; EG1 300M = 1.00 / 1.00 at 768, 0.97 / 1.00 at 512, 0.90 / 1.00 at 256, 0.83 / 0.93 at 128. EG2 at 256 dims is the sweet spot.

Vector store (20,000 × 256-d, k = 20, better-sqlite3 11.10, SQLite 3.49.2, sqlite-vec 0.1.9): vec0 KNN p50 3.99 ms (0.43 ms with an `owner` partition filter), brute-force JS over one Float32Array p50 6.9 ms, loading 20k BLOBs from SQLite 28 ms, FTS5 `porter unicode61` bm25 top-20 p50 8.5 ms, index build 0.45 s, DB size 78 MB with both. sqlite-vec's native part is a 168 KB per-platform optional dependency; the plain-JS scan needs nothing. Package footprints: node-llama-cpp 274 MB + 18 MB Metal binary; onnxruntime-node 287 MB; the MLX venv several GB; a llama.cpp release tarball 16 MB.

Cosine calibration for the excerpt cutoff (EG2, 256-d, live probe): relevant top hits 0.70-0.80 (bike parking 0.705, boiler vendor 0.780, session code 0.763, beta launch 0.748, sourdough 0.796); unrelated or nonsense queries top out at 0.62-0.67. The semantic list drops candidates under 0.60 and automatic excerpts need 0.68 or a keyword match.

What this decided: llama-server is the only runtime here that serves EmbeddingGemma 2 at full speed with batching today (Ollama and node-llama-cpp need upstream updates, transformers.js is CPU-bound for bulk, MLX is Python and lacks the model). 256-d costs nothing measurable on EG2. Brute-force vectors are within 3 ms of sqlite-vec at 20k chunks.

## Appendix B: retrieval eval

`pnpm --filter @boathouse/server eval:rag` over a 30-document corpus (12 notes, 4 code files, 2 sheets, 2 transcripts, 2 PDF-style texts, 8 memory lines; 71 chunks), 40 questions as bot-a: 20 share a content word with the answer passage, 20 share none (checked programmatically), plus 2 whose answer belongs to bot-b (isolation). Local rows ran EmbeddingGemma 2 270M Q8_0 on llama.cpp b11799 on this M2 Pro; k = 10 retrieved, scored at 5.

Final (weighted-score fusion, stopwords dropped from the keyword query, `minSim` 0.60):

| mode | R@1 | R@5 | MRR | keyword R@5 | paraphrase R@5 | isolation |
|---|---|---|---|---|---|---|
| keyword (FTS5 only) | 0.53 | 0.53 | 0.53 | 1.00 | 0.05 | ok |
| hybrid, fake embedder (CI) | 0.30 | 0.55 | 0.41 | 1.00 | 0.10 | ok |
| semantic only, local 256-d | 0.80 | 0.93 | 0.85 | 1.00 | 0.85 | ok |
| **hybrid, local 256-d** | 0.80 | 0.90 | 0.85 | 1.00 | 0.80 | ok |
| hybrid, local 128-d | 0.78 | 0.90 | 0.83 | 1.00 | 0.80 | ok |
| hybrid, local 512-d | 0.88 | 0.90 | 0.90 | 1.00 | 0.80 | ok |

Median query 15-20 ms including the embed call; indexing the 71 chunks 2.3 s warm (13.5 s on a cold engine). The hybrid sits 0.05 under pure vectors on paraphrases and keeps exact matches first, which pure vectors do not guarantee.

How it got here: the first run with reciprocal rank fusion and no stopword filter scored hybrid R@5 0.80 / paraphrase 0.60. Dropping stopwords from the keyword query took keyword-only paraphrase recall from 0.15 to an honest 0.05 but dropped the RRF hybrid to 0.40, because RRF rewards presence in both lists and the keyword list for a paraphrase is noise; the vector list alone was at 0.85. Replacing RRF with the weighted sum recovered 0.80. 128 / 256 / 512 dims are within noise of each other on this corpus, which supports 256 as the default. The remaining misses are paraphrases that need world knowledge a 270M model does not reliably have ("East Africa" for a Nairobi roster row, "two-wheeler" for bike parking).

The CI test (fake embedder) asserts hybrid ≥ keyword on paraphrases and no loss on keyword questions; the local test (`BOATHOUSE_EVAL_LOCAL=1`) asserts R@5 ≥ 0.85 and paraphrase R@5 ≥ 0.75.
