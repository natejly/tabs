import type { Catalog } from './i18n'
import fr from './locales/fr.json' with { type: 'json' }

/** French: every message in i18n/en.json (locales/fr.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const FR: Catalog = fr as Catalog
