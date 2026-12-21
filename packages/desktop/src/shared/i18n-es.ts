import type { Catalog } from './i18n'
import es from './locales/es.json' with { type: 'json' }

/**
 * Spanish (neutral Latin American): every message in i18n/en.json, translated (locales/es.json, generated from the extracted catalog).
 * Messages that stay the same in Spanish (paths, code samples, product names such as 1Password) hold the English text, so the file has every key.
 * Plural entries carry the forms Intl.PluralRules('es') names: one, many (millions: "1.000.000 de ..." reads the same as other), other.
 * The i18n test checks that every key exists in en.json, that none is missing and that the {placeholders} and <tags> match.
 */
export const ES: Catalog = es as Catalog
