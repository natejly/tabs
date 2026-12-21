import type { Catalog } from './i18n'
import de from './locales/de.json' with { type: 'json' }

/** German: every message in i18n/en.json (locales/de.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const DE: Catalog = de as Catalog
