import type { ComponentSpec, ParamSpec } from './types.js'

// The single table the parser validates against and the prompt doc is generated from.
// Param syntax: `name:type` (required) or `name?:type`; `type` of `a|b|c` is an enum of strings.
const param = (s: string): ParamSpec => {
  const m = /^(\w+)(\?)?:(.+)$/.exec(s.trim())!
  const [, name, opt, type] = m
  return { name, required: !opt, ...(type.includes('|') ? { type: 'enum', enum: type.split('|') } : { type }) }
}
const c = (name: string, params: string, help: string, container?: true): ComponentSpec =>
  ({ name, params: params ? params.split(',').map(param) : [], help, ...(container ? { container } : {}) })

const TONE = 'tone?:good|warn|bad|info|muted'

export const COMPONENTS: Record<string, ComponentSpec> = Object.fromEntries([
  c('Stack', 'children:children, gap?:sm|md|lg', 'vertical layout', true),
  c('Row', 'children:children, gap?:sm|md|lg, align?:start|center|end', 'horizontal layout, wraps on narrow screens', true),
  c('Grid', 'children:children, cols?:number', 'equal-width grid, cols default 2', true),
  c('Card', 'title:string, children:children', 'titled box', true),
  c('Tabs', 'tabs:children', 'tab bar; children are Tab components', true),
  c('Tab', 'label:string, children:children', 'one tab inside Tabs', true),
  c('Accordion', 'title:string, children:children', 'collapsible section', true),
  c('Divider', '', 'horizontal line'),
  c('Heading', 'text:string, level?:number', 'heading, level 1 to 3'),
  c('Text', `text:string, ${TONE}`, 'plain text (no markdown or HTML)'),
  c('Tag', `text:string, ${TONE}`, 'small label chip'),
  c('Progress', 'value:number, max?:number, label?:string', 'progress bar, max default 100'),
  c('Input', 'label:string, bind:bind, placeholder?:string', 'text field bound to a $var'),
  c('NumberInput', 'label:string, bind:bind, min?:number, max?:number, step?:number', 'number field bound to a $var'),
  c('Select', 'label:string, bind:bind, options:array', 'dropdown; options is an array of strings'),
  c('Slider', 'label:string, bind:bind, min:number, max:number, step?:number', 'slider bound to a $var'),
  c('Checkbox', 'label:string, bind:bind', 'checkbox, $var is true/false'),
  c('Switch', 'label:string, bind:bind', 'toggle, $var is true/false'),
  c('DatePicker', 'label:string, bind:bind', 'date field, $var is YYYY-MM-DD'),
  c('Button', 'label:string, action:action, variant?:primary|secondary|danger', 'button that runs an action'),
  c('Table', 'columns:array, rows:array, source?:string', 'columns [{key, label, type?: string|number|date}], rows array of objects (max 500)'),
  c('Chart', 'type:bar|line|pie, labels:array, series:array, source?:string', 'series [{name, values}], one value per label. For figures you read somewhere, set source on Chart and Table ("where, as of when")'),
  c('Stat', `label:string, value:any, unit?:string, ${TONE}, previous?:number, goodWhen?:up|down`, 'big number with a label; previous shows the change, goodWhen colours it'),
  c('Math', 'tex:string', 'LaTeX formula'),
  c('Diagram', 'src:string', 'Mermaid diagram source'),
  c('Code', 'code:string, lang?:string', 'code block'),
  c('Link', 'label:string, url:string', 'https link, opens in the browser on click'),
  c('Image', 'blobId:string, alt:string', 'image from the file store'),
].map((s) => [s.name, s]))
