# How a language is added to Tabs

Worktree: /Users/natejly/Desktop/personal-agent/wt.noindex/i18n-langs (branch feat/i18n-languages, from origin/build 3155534f6). Paths below are relative to it. Source reads: docs/i18n.md, `packages/desktop/src/shared/i18n.ts`, `i18n-es.ts`, `src/test/i18n.test.ts`, `scripts/i18n.mjs`, audit-1219/parity/C11.md and P132-full.md.

## Files to touch for one language `<id>`

1. `packages/protocol/src/index.ts:181`: `UI_LANGUAGES = ['system', 'en', 'es', 'en-XA'] as const`; add `'<id>'` (the Settings value and server validation read this).
2. `packages/desktop/src/shared/i18n.ts`: add `{ id: '<id>', name: '<name in itself>' }` to `LOCALES` (a module-load check throws if `UI_LANGUAGES` and `LOCALES` disagree), import the wrapper and add `registerCatalog('<id>', X)` next to `registerCatalog('es', ES)`.
3. `packages/desktop/src/shared/locales/<id>.json`: the catalog (the translation work).
4. `packages/desktop/src/shared/i18n-<id>.ts`: wrapper, copy of `i18n-es.ts`:
   ```ts
   import type { Catalog } from './i18n'
   import de from './locales/de.json'
   export const DE: Catalog = de as Catalog
   ```
5. Third-party notice if T3 seeds are used (see T3-NOTICE.md).
6. `src/test/i18n.test.ts` needs no edit: it loops over every `LOCALES` entry that is not `en` or pseudo.

Register a language only when its file is complete (the test fails otherwise).

## Catalog file format (`locales/<id>.json`)

One flat JSON object, same key set as `packages/desktop/i18n/en.json` (currently 4,950 keys, 22 plural), same order recommended. Value is a string, or for plural messages an object of forms.

- **Key form**: the English source text itself, verbatim, including leading or trailing spaces, `…`, `·`, newlines (`\n`). Never edit a key.
  Example: `"Chat width": "Breite der Unterhaltung"`; with space: `" · draft": " · Entwurf"` (keep the leading space and the middle dot).
- **Placeholder syntax**: `{name}` made of letters, digits, `_` (`{n}`, `{v0}`, `{marketplace}`). Keep every placeholder, the same number of times, do not translate the name, and move it where the grammar needs it.
  Example (es): `"Open link as {name}": "Abrir enlace como {name}"`. `t()` fills `{x}` from the vars; an unknown name stays as written.
- **Rich-text tags**: `<c>text</c>` (lowercase letter then letters or digits), created by `rich('...<c>..</c>', { c: fn })`. Keep tags paired and counted equal. Note: en.json today has 0 tag keys (rich() strings are not extracted); the test and `tools/check.mjs` still enforce them in case they appear.
  Example: `rich('Open <a>{host}</a> and sign in.')` would be the key `"Open <a>{host}</a> and sign in."` and `"Öffne <a>{host}</a> und melde dich an."`.
- **Plural**: `tn(n, one, other)` stores the entry under the English `other` form; `en.json` holds `{ "one": ..., "other": ... }` as the value. A translation is an object with every category `Intl.PluralRules(<id>).resolvedOptions().pluralCategories` lists (`one`, `few`, `many`, `other`, `zero`, `two`). Each form keeps `{n}` (a form may drop `{n}` only if the English `one` form does, e.g. "A download is in progress"). `{n}` is already formatted for the locale. Lookup: category of `n`, else `other`.
  Example (es, which needs one, many, other):
  `" · {n} agents": { "one": " · {n} agente", "many": " · {n} agentes", "other": " · {n} agentes" }`.
  Required forms (Node 22 ICU): ru, pl: one, few, many, other; fr, pt-BR, es: one, many, other; de, sv: one, other; ja, ko, zh-Hans: other only. `tools/check.mjs` asks Intl, so it is the authority.
- **Same in every language**: text that is code, a path, JSON, a URL or a product name (for example `{ "mcpServers": ... }`, `.dark [data-slot] { }`, `1Password`) holds the English text, so the file still has the key. Keys with doubled braces such as `{{body.x}}` are templates the app fills: leave those tokens untouched.

## Runtime fallback

- `t(src, vars)`: looks up `catalogs.get(current)[src]`; missing key (or `en`) returns the English `src` itself, so a gap shows English, never a blank or a key id. A plural object in `t()` uses `other`.
- `tn(n, one, other)`: `lookup(other)`; if the entry is a string it is used for all counts; else `entry[PluralRules(current).select(n)] ?? entry.other ?? (n === 1 ? one : other)`.
- `resolveLocale(pref, system)`: `pref` is a `LOCALES` id (else `en`); `system` picks the first of the computer's languages that matches a non-pseudo `LOCALES` id exactly (case-insensitive) or whose base tag (`tag.split('-')[0]`) equals an id; else `en`. `localeTag()` gives Intl its tag (undefined for en).
- Known gap for the new ids: the base-tag rule compares the system base tag to the full id, so a Mac set to `pt` or `pt-PT` never matches `pt-BR`, and `zh-CN` / `zh-Hans-CN` never matches `zh-Hans`. Add an alias step to `resolveLocale`: `zh`, `zh-CN`, `zh-SG`, `zh-Hans*` -> `zh-Hans` (not `zh-TW`, `zh-HK`, `zh-Hant*`); `pt`, `pt-*` -> `pt-BR`; add a case to the `resolveLocale` test.
- `document.documentElement.lang` is set to the locale id; Intl accepts `zh-Hans` and `pt-BR`.

## Tooling

`pnpm i18n:check` (ratchet and stale en.json), `pnpm i18n extract` (rewrites en.json from `t`, `tn`, `msg` calls). After a new `t()` in source, run extract and add the key to every shipped language, or the completeness test fails.

## This run's translation workflow

- `keys.json` (4,950 objects) and `chunks/c01..c11.json` (about 450 each): `{ key, en, plural, placeholders, tags, context? }`, where `en` is a string or `{one, other}`.
- Output of a chunk: a JSON object `{ "<key>": "<text>" | {form: text} }` for exactly the chunk's keys, checked by `node tools/check.mjs <chunk.json> <out.json> <lang>`. Merge all chunk outputs into `locales/<id>.json` in en.json order.
- `t3seed/<id>.json`: 837 keys per language to reuse as is (T3 MIT text, T3-NOTICE.md), only plain strings with identical English. Short words may differ in sense (check `context`).
- `terms.json`: glossary; entries with `keepEnglishInEveryLanguage: true` stay English.

## Round 2 (fix for review I18N-1)

- PR body copied to audit-1219/prs/I18N.md (blocking item 2).
- Blocking item 1 (desktop suite 30 failures, 14 top-level source-scan files) is a build baseline failure shown by the review to be identical with origin/build's versions of the four touched files; out of this package's scope, not fixed here. Recommend its own package.
- Minor fixed: zh-Hans.json "重新命名" -> "重命名" (8 strings, mainland wording); test `zh-Hans uses mainland wording for rename` in src/test/i18n.test.ts (fails on the previous catalog). The order-dependent `getCatalog('de') === undefined` assertion was removed and replaced with a content check.
- Left: ja "接続" duplicate and "提供" for Providers (stylistic, needs a native reviewer); first-paint English flash; packaged-build chunk loading untested.
