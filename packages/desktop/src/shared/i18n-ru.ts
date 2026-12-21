import type { Catalog } from './i18n'
import ru from './locales/ru.json' with { type: 'json' }

/** Russian: every message in i18n/en.json (locales/ru.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const RU: Catalog = ru as Catalog
