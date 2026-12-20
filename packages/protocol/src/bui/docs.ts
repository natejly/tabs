import { FUNCTIONS } from './evaluate.js'
import { COMPONENTS } from './registry.js'
import type { ComponentSpec } from './types.js'

const sig = (c: ComponentSpec) => `${c.name}(${c.params.map((p) => (p.type === 'bind' ? '$var' : p.name) + (p.required ? '' : '?')).join(', ')})`
const line = (c: ComponentSpec) => {
  const enums = c.params.filter((p) => p.enum).map((p) => `${p.name}: ${p.enum!.join('|')}`)
  return `${sig(c)} - ${[c.help, ...enums].join('; ')}`
}

/** Worked examples shown in the doc; tests check they parse with zero warnings. */
export const EXAMPLES: { name: string; src: string }[] = [
  {
    name: 'calculator',
    src: `$nights = 3
$rate = 120
root = Card("Trip budget", [Row([NumberInput("Nights", $nights, 1, 30), NumberInput("Per night", $rate, 0, 2000)]), Stat("Total", total, "USD")])
total = $nights * $rate`,
  },
  {
    name: 'table with filter and button',
    src: `$max = 400
$pick = "none"
root = Stack([Slider("Max price", $max, 100, 900, 10), Table(cols, shown), Text(@Concat(@Count(shown), " flights")), Button("Ask about cheapest", @ToAssistant("Compare the cheapest", {max: $max}))])
cols = [{key: "carrier", label: "Carrier"}, {key: "price", label: "Price", type: "number"}]
shown = @Sort(@Filter(data.flights, "price", "<=", $max), "price", "asc")`,
  },
]

/** The lazy component reference returned by the ui_components tool. Generated from COMPONENTS and FUNCTIONS. */
export function uiComponentsDoc(): string {
  return [
    'BUI: the language of ui_render specs. One statement per line: name = Component(args). Arguments are positional; ? marks optional ones.',
    'Rules:',
    '- Define root = ...; other statements are referenced by name (forward references are fine, no cycles).',
    '- $var = literal declares state with its default. Inputs bind to a $var; any expression can read it.',
    '- data is a read-only global holding the JSON passed to ui_render: data.rows, data.items[0].name; data.rows.price is a column.',
    '- Expressions: + - * / % == != < > <= >= && || ! ?:, "text", numbers, true false null, [a, b], {key: v}. Text is plain, never HTML or markdown. No colors or CSS: use tone and variant.',
    '- A ternary can choose between components: $x ? Text("a") : Text("b")',
    '- Actions for Button: @ToAssistant("message", {key: $var}) sends text plus context to the assistant; @Set($v, expr); @Reset($v); @OpenUrl("https://..."); Action([a, b]) runs several.',
    '- Limits: 64 KB, 400 statements, 1500 nodes, depth 16. Unknown components and functions are dropped with a warning; fix them and call again.',
    '',
    'Components:',
    ...Object.values(COMPONENTS).map(line),
    '',
    'Functions (@Name(...)):',
    ...Object.values(FUNCTIONS).map((f) => `@${f.sig} - ${f.doc}`),
    '',
    ...EXAMPLES.flatMap((e) => [`Example, ${e.name}:`, e.src, '']),
  ].join('\n').trimEnd()
}

/** Always-on prompt text for the genui plugin (hot path, keep under 650 chars). */
export const UI_GUIDE = `Generative UI: ui_render {title, spec, data?} draws small in-chat widgets (forms, calculators, quick tables and charts) with live inputs; ui_edit for small changes. Dashboards, trackers, live views, pages, games or custom code are canvases: use canvas_create. Before your first UI in a session call tool_search for ui_render ui_components (component reference). Spec shape, one statement per line, root required, forward refs fine:
$n = 2
root = Stack([Heading("Title", 2), NumberInput("Qty", $n, 1, 9), Stat("Total", total, "USD")])
total = $n * data.price
Buttons: Button("Send", @ToAssistant("text", {n: $n})). Fix any warnings ui_render returns.`
