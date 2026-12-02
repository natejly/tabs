import { DOMParser as XmlDomParser, XMLSerializer as XmlSerializer } from '@xmldom/xmldom'

// @xmldom's own typings differ from lib.dom; it implements the same DOM surface the helpers use, so present it as lib.dom (it also runs under node, where the unit tests live).
export const parseXml = (s: string): Document => new (XmlDomParser as unknown as typeof globalThis.DOMParser)().parseFromString(s, 'text/xml')
export const serializeXml = (d: Document): string => new (XmlSerializer as unknown as typeof globalThis.XMLSerializer)().serializeToString(d)
