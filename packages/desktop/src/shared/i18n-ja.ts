import type { Catalog } from './i18n'
import ja from './locales/ja.json' with { type: 'json' }

/** Japanese: every message in i18n/en.json (locales/ja.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const JA: Catalog = ja as Catalog
