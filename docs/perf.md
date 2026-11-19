# Perceived speed

Measured with `node scripts/perf.mjs`. Each run uses its own port in 47000–48999, a temp data directory, and `--user-data-dir`. Provider API keys are set empty so a `.env` file cannot turn on a live embedder. The model is the fake provider. The owner's app and data directories are not used.

| | Before | After |
|---|---:|---:|
| Cold start to composer, median of 3 | 16.5 s | 3.8 s |
| Time to first reply token, median of 3 | 1559 ms | 59 ms |
| Electron main RSS, idle, median of 3 | 90 MB | 143 MB |
| Server RSS, idle | 98 MB | 92 MB |
| Server RSS, 3 runs waiting on approval | 78 MB | 136 MB |

Samples:

- Cold start before: 13.6 s, 17.3 s, 16.5 s. After: 4.4 s, 3.7 s, 3.8 s.
- First token before: 1527 ms, 1559 ms, 1933 ms. After: 99 ms, 55 ms, 59 ms.
- Main RSS before: 84 MB, 90 MB, 105 MB. After: 143 MB, 145 MB, 141 MB.

Cold start is the time from spawning Electron until `textarea[aria-label="Message"]` is in the page. Each sample gets a fresh data dir.

First token is the time from `POST /api/sendPrompt` until the SSE `assistant_text` whose `replyTo` is that send. A warmup send is discarded. The agent is idle before each sample, so the number is a fresh turn. A message that arrives while a reply is still streaming still waits out the burst window.

The three runs are three agents. Settings set `assistant.decide` off and `box_shell` to needs-approval. The fake model calls `box_shell`. RSS is sampled when all three statuses are `waiting`. RSS is `ps` resident size. It moved between launches; the main-process number did not drop.

The chat bundle (`index.html`'s script) went from 2.8 MB to 1.2 MB. Settings, the Bot panel, and the document viewer are separate chunks loaded on open.

## What changed

- Library, Settings, Inbox, the Bot editor, crews, and onboarding load when opened. The side panel, its Code and document viewers, and widget modules do the same.
- A single owner message starts the model call after a short grace (40 ms). Two messages inside the existing burst window still become one turn.
- Plugin notes and attachment reads run together. The system prompt is built after the notes, so a note can land in it. The manifest of injected context is saved after the model call has started. A retrieval search that does not finish in 1.5 s is skipped.
- The stable persona blocks (product prompt and persona, up to the cache breakpoint) are reused for the same Bot.
- Job log tails read the last bytes of the file. A finished box job drops its in-memory tail.
- `--user-data-dir` is left alone, so a measurement launch does not attach to the owner's profile.
