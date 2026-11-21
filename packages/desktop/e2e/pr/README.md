# Scoped PR specs

Each PR or run writes `<branch-slug>.spec.ts` here covering only what it changes (branch name with `/` and other unsafe characters replaced by `-`, e.g. `b3/voice` -> `b3-voice.spec.ts`). `pnpm test:scoped` runs it. Import `test`/`expect` from `../fixtures`. Specs stay in the repo and join the nightly full suite. See `docs/testing.md`.
