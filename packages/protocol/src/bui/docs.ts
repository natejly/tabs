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
  {
    name: 'choices',
    src: `root = Card("Which time?", [Row([Button("Morning", @ToAssistant("Morning")), Button("Afternoon", @ToAssistant("Afternoon"))])])`,
  },
  {
    name: 'chart and progress',
    src: `root = Stack([Chart("bar", ["Mon","Tue"], [{name: "Runs", values: [3, 5]}]), Progress(2, 5, "Steps done")])`,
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
    '- One answer per widget: after a @ToAssistant button is clicked the widget shows it was answered and its send buttons stop working.',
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

/** Always-on prompt text for the genui plugin (hot path, keep under 650 chars): when to draw, and the spec shape. */
export const UI_GUIDE = `Drawing: plain text is the default. Draw only when a picture or control clearly helps (compare numbers, pick a choice, fill in details, show steps). A short table: markdown. A flow: a \`\`\`mermaid block. Charts, forms, choices, progress: ui_render {title, spec, data?}; read ui_components first. Pages and apps: canvas_create. Spec: one statement per line, root required:
$n = 2
root = Stack([NumberInput("Qty", $n), Stat("Total", total), Button("Send", @ToAssistant("text", {n: $n}))])
total = $n * data.price`
