import type { Catalog } from './i18n'
import pl from './locales/pl.json' with { type: 'json' }

/** Polish: every message in i18n/en.json (locales/pl.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const PL: Catalog = pl as Catalog
