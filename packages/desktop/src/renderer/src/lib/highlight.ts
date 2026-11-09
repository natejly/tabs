import { createElement, type ReactNode } from 'react'
import { createLowlight } from 'lowlight'
import typescript from 'highlight.js/lib/languages/typescript'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import bash from 'highlight.js/lib/languages/bash'
import python from 'highlight.js/lib/languages/python'
import xml from 'highlight.js/lib/languages/xml'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import yaml from 'highlight.js/lib/languages/yaml'
import sql from 'highlight.js/lib/languages/sql'
import swift from 'highlight.js/lib/languages/swift'
import markdown from 'highlight.js/lib/languages/markdown'

// Per-language imports, never `common`/`all`: this module is a lazy chunk and each grammar costs bytes. Built-in aliases cover ts/tsx/js/jsx/sh/py/html/yml/md.
const lowlight = createLowlight({ typescript, javascript, json, bash, python, xml, css, diff, yaml, sql, swift, markdown })

type HNode = { type: string; value?: string; tagName?: string; properties?: { className?: unknown }; children?: HNode[] }

// Elements are always a <span> with only className, so model output (or a fence containing markup) can never become a real tag or attribute.
const toReact = (nodes: HNode[], key = ''): ReactNode[] => nodes.map((n, i) => {
  if (n.type === 'text') return n.value ?? ''
  const cls = Array.isArray(n.properties?.className) ? n.properties.className.filter((c): c is string => typeof c === 'string').join(' ') : ''
  return createElement('span', { key: `${key}${i}`, className: cls || undefined }, ...toReact(n.children ?? [], `${key}${i}.`))
})

/** Highlighted children for a fence, or null (unknown language, or a grammar threw) so the caller keeps plain text. Never auto-detects. */
export function highlightCode(lang: string, code: string): ReactNode[] | null {
  if (!lang || !lowlight.registered(lang)) return null
  try { return toReact(lowlight.highlight(lang, code).children as HNode[]) } catch { return null }
}
