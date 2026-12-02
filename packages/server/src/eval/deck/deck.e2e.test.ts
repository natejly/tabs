// Headless QA of the deck plugin: a scripted model builds, renders, checks and views a 9-slide deck through the real HTTP -> loop -> toolpipeline path.
// Gated: DECK_E2E=1 (pnpm e2e:deck). DECK_E2E_ROOT keeps the data root (renders, grid.png, d4-result.json) for inspection. Needs LibreOffice + pdftoppm.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { serve } from '@hono/node-server'
import type { BetaMessage, ClaudeClient, TurnRequest } from '../../claude.js'
import { ensureToken, loadConfig } from '../../config.js'
import { createCtx, recover } from '../../ctx.js'
import { createApp } from '../../http.js'
import { filesDir } from '../../plugins/files/paths.js'
import { text } from '../../testutil.js'
import { viewOf } from '../loop/scripted.js'

const PY = (fixed: boolean) => String.raw`
import zlib, struct
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_CONNECTOR
from pptx.enum.text import MSO_AUTO_SIZE
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
FIXED = ${fixed ? 'True' : 'False'}
INK, ACC, SOFT = RGBColor(0x1F,0x2A,0x44), RGBColor(0x00,0x35,0x6B), RGBColor(0xE6,0xEE,0xF7)
prs = Presentation(); prs.slide_width = Inches(13.333); prs.slide_height = Inches(7.5)
def tb(s, x, y, w, h, lines, size=20, bold=False, color=INK):
    t = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)); tf = t.text_frame; tf.word_wrap = True; tf.auto_size = MSO_AUTO_SIZE.NONE
    for i, l in enumerate(lines if isinstance(lines, list) else [lines]):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph(); r = p.add_run(); r.text = l; r.font.size = Pt(size); r.font.bold = bold; r.font.color.rgb = color; r.font.name = 'Arial'
    return t
def slide(title, notes):
    s = prs.slides.add_slide(prs.slide_layouts[6]); tb(s, 0.7, 0.5, 11.9, 1.0, title, 36, True, ACC); s.notes_slide.notes_text_frame.text = notes; return s
def box(s, x, y, w, h, label, fill=SOFT):
    b = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h)); b.fill.solid(); b.fill.fore_color.rgb = fill; b.line.color.rgb = ACC
    tf = b.text_frame; tf.word_wrap = True; p = tf.paragraphs[0]; r = p.add_run(); r.text = label; r.font.size = Pt(18); r.font.color.rgb = INK; r.font.name = 'Arial'; return b
def arrow(s, a, b):
    c = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, a.left + a.width, a.top + a.height // 2, b.left, b.top + b.height // 2); c.line.color.rgb = ACC; c.line.width = Pt(2.5)
    c.line._get_or_add_ln().append(c.line._ln.makeelement('{http://schemas.openxmlformats.org/drawingml/2006/main}tailEnd', {'type': 'triangle'}))
def png(w, h):
    raw = b''.join(b'\x00' + bytes(v for x in range(w) for v in (30 + x * 200 // w, 90 + y * 120 // h, 160)) for y in range(h))
    ch = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw)) + ch(b'IEND', b'')
open('arch.png', 'wb').write(png(400, 200))

s = prs.slides.add_slide(prs.slide_layouts[6]); tb(s, 0.9, 2.0, 11.5, 2.0, 'CPSC 490 Senior Project: Progress Update', 44, True, ACC); tb(s, 0.9, 4.2, 11.5, 0.8, 'Yale Computer Science, fall term check-in', 24); s.notes_slide.notes_text_frame.text = 'Welcome.'
s = slide('The problem', 'Why this matters.'); tb(s, 0.7, 1.8, 11.9, 4.5, ['Students lose track of coursework deadlines across five syllabi.', 'Existing calendars do not understand assignment weight.', 'Goal: one planner that ranks work by grade impact.'], 24)
s = slide('Approach', 'How we are solving it.'); tb(s, 0.7, 1.8, 11.9, 4.5, ['Parse syllabi into structured deadlines.', 'Score each item by grade weight and effort.', 'Schedule study blocks around fixed commitments.'], 24)
s = slide('Architecture', 'Four stages, left to right.'); bs = [box(s, 0.7 + i * 3.1, 3.0, 2.3, 1.4, l) for i, l in enumerate(['Syllabus parser', 'Scoring engine', 'Scheduler', 'Calendar sync'])]
for a, b in zip(bs, bs[1:]): arrow(s, a, b)
s = slide('Progress so far', 'Timeline of milestones.'); ln = s.shapes.add_connector(MSO_CONNECTOR.STRAIGHT, Inches(1.2), Inches(4.2), Inches(12.1), Inches(4.2)); ln.line.color.rgb = ACC; ln.line.width = Pt(3)
for i, (m, d) in enumerate([('Proposal', 'Sep'), ('Parser', 'Oct'), ('Scoring', 'Nov'), ('Scheduler', 'Dec'), ('Demo', 'Jan')]):
    x = 1.2 + i * 2.2; o = s.shapes.add_shape(MSO_SHAPE.OVAL, Inches(x - 0.15), Inches(4.05), Inches(0.3), Inches(0.3)); o.fill.solid(); o.fill.fore_color.rgb = ACC; tb(s, x - 0.9, 3.0, 1.8, 0.6, m, 18, True); tb(s, x - 0.9, 4.6, 1.8, 0.6, d, 18)
s = slide('Results', 'Accuracy and the benchmark table.'); cd = CategoryChartData(); cd.categories = ['CS 223', 'CS 365', 'MATH 244', 'ECON 115']; cd.add_series('Deadline recall %', (92, 88, 95, 81))
g = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.7), Inches(1.8), Inches(6.2), Inches(4.8), cd).chart; g.has_legend = False; g.font.size = Pt(14)
t = s.shapes.add_table(4, 2, Inches(7.4), Inches(2.2), Inches(5.2), Inches(2.4)).table
for r, row in enumerate([('Metric', 'Value'), ('Syllabi parsed', '34'), ('Avg recall', '89%'), ('Latency', '1.2 s')]):
    for c, v in enumerate(row): t.cell(r, c).text = v; t.cell(r, c).text_frame.paragraphs[0].runs[0].font.size = Pt(18)
s = slide('Pipeline overview', 'Generated diagram.'); s.shapes.add_picture('arch.png', Inches(3.6), Inches(1.9), Inches(6.0), Inches(3.0)); tb(s, 3.6, 5.2, 6.0, 0.6, 'Figure: synthetic gradient standing in for the pipeline plot', 16)
s = slide('Challenges', 'What has been hard.')
if FIXED: tb(s, 0.7, 1.8, 11.9, 4.0, ['Syllabus formats vary wildly between departments.', 'Grade weights are often stated in prose.', 'Calendar APIs rate-limit bulk writes.', 'Testing needs real syllabi from several terms.'], 24)
else: tb(s, 0.7, 1.8, 5.5, 1.2, ['Syllabus formats vary wildly between departments and instructors.', 'Grade weights are often stated in prose rather than tables.', 'Calendar APIs rate-limit bulk writes during initial sync.', 'Testing needs real syllabi from several terms of study.', 'Time zones and daylight saving shifts break due dates.', 'Instructors revise deadlines mid-term without notice.', 'Scanned PDFs need OCR before parsing.'], 20)
s = slide('Next steps', 'Plan for the rest of the term.'); tb(s, 0.7, 1.8, 11.9, 4.5, ['Finish the scheduler and add drag-to-adjust.', 'Run a two-week pilot with five classmates.', 'Write up results for the final report.'], 24)
prs.save('deck.pptx')
`

const ROOT_KEEP = process.env.DECK_E2E_ROOT
test('deck plugin: build, render, check, view without approval cards', { skip: !process.env.DECK_E2E }, async () => {
  const root = ROOT_KEEP ?? fs.mkdtempSync(path.join(os.tmpdir(), 'deck-d4-'))
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const port = 47000 + Math.floor(Math.random() * 1999)
  const bad = /overflow|overlap|stretched/
  let finalText = ''
  let lastV: ReturnType<typeof viewOf> | undefined
  // Reactive scripted model: the next step depends on the last tool result in the request.
  const claude: ClaudeClient = {
    async stream(req: TurnRequest) {
      const v = (lastV = viewOf(req, 0, 0)), last = v.calls.at(-1), id = () => `t${Math.random().toString(36).slice(2, 10)}`
      const tu = (name: string, input: Record<string, unknown>) => ({ type: 'tool_use', id: id(), name, input })
      const build = (fixed: boolean) => [tu('deck_build', { lang: 'python', job: 'cpsc490', script: PY(fixed) })]
      let content: unknown[]
      if (!last) content = [text('Building the deck.'), ...build(false)]
      else if (last.name === 'deck_build') content = [tu('deck_render', { file: /(decks\/cpsc490\/[\w.-]+\.pptx)/.exec(last.result ?? '')![1] })]
      else if (last.name === 'deck_render') content = [tu('deck_check', { file: String(last.input.file) })]
      else if (last.name === 'deck_check') { // view every page in one message
        const render = v.called('deck_render').at(-1)!
        content = (/Pages[^:]*: (.*?)\. See them/.exec(render.result ?? '')![1]!).split(', ').map((p) => tu('deck_view', { page: p }))
      } else { // deck_view results are in: decide from the last check
        const chk = JSON.parse(v.called('deck_check').at(-1)!.result!) as { errors: number; issues: { kind: string }[] }
        const rounds = v.called('deck_build').length
        if ((chk.errors || chk.issues.some((i) => bad.test(i.kind))) && rounds < 3) content = build(true)
        else { finalText = `Your deck is ready: ${rounds} build round(s), 0 layout errors.`; content = [text(finalText)] }
      }
      const toolish = content.some((b) => (b as { type: string }).type === 'tool_use')
      return { id: 'm', type: 'message', role: 'assistant', model: req.model, content, stop_reason: toolish ? 'tool_use' : 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } as unknown as BetaMessage
    },
    async review() { return { verdict: 'ask', reason: 'e2e' } },
  }
  const cfg = loadConfig({ ...process.env, PORT: String(port) }, root)
  const ctx = createCtx({ claude, cfg })
  await recover(ctx)
  const token = ensureToken(cfg.dataRoot)
  const server = serve({ fetch: createApp(ctx, token).fetch, port, hostname: '127.0.0.1' })
  const api = async (p: string, init: RequestInit = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${p}`, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
    assert.ok(r.ok, `${p} -> ${r.status}`)
    return r
  }
  try {
    const plugins = ctx.plugins.defaultIds().filter((p) => p !== 'computer')
    const bot = await (await api('/api/agents', { method: 'POST', body: JSON.stringify({ name: 'School', emoji: '🎓', role: 'Yale CS coursework helper', plugins }) })).json() as { id: string }
    assert.ok(!ctx.plugins.idsFor(ctx.agents.get(bot.id)!).includes('computer'))
    assert.ok(ctx.plugins.idsFor(ctx.agents.get(bot.id)!).includes('genui'))

    const seen = new Set<string>()
    await api('/api/sendPrompt', { method: 'POST', body: JSON.stringify({ agentId: bot.id, messageId: 'm1', text: 'Make my CPSC 490 senior project progress deck' }) })
    const t0 = Date.now()
    while (!finalText && Date.now() - t0 < 840_000) { for (const a of await (await api('/api/approvals')).json() as { id: string }[]) seen.add(a.id); await new Promise((r) => setTimeout(r, 500)) }
    assert.ok(finalText, 'the scripted turn never finished')
    await new Promise((r) => setTimeout(r, 1500))
    for (const a of await (await api('/api/approvals')).json() as { id: string }[]) seen.add(a.id)

    const entries = (await (await api(`/api/agents/${bot.id}/transcript?limit=500`)).json() as { entries: Record<string, unknown>[] }).entries
    const cardsInTranscript = entries.filter((e) => 'approvalId' in e).length
    const calls = lastV!.calls
    const errored = calls.filter((c) => c.isError)
    assert.equal(errored.length, 0, `tool errors: ${JSON.stringify(errored.map((c) => [c.name, c.result?.slice(0, 300)]))}`)
    const seq = calls.map((c) => c.name)
    const rounds = calls.filter((c) => c.name === 'deck_check').map((c, i) => {
      const r = JSON.parse(c.result!) as { errors: number; warnings: number; issues: { slide: number; level: string; kind: string }[] }
      const perSlide: Record<string, string[]> = {}
      for (const x of r.issues) (perSlide[x.slide] ??= []).push(`${x.level}:${x.kind}`)
      return { round: i + 1, errors: r.errors, warnings: r.warnings, perSlide }
    })
    const lastRound = rounds.at(-1)!
    assert.equal(lastRound.errors, 0)
    assert.ok(!JSON.stringify(lastRound.perSlide).match(bad), 'final round still has overflow/overlap/stretched')
    assert.ok(rounds.length >= 2, 'expected the planted defect to force a rebuild')
    // every round: build -> render -> check -> view...
    for (const [i, c] of calls.entries()) if (c.name === 'deck_build') assert.deepEqual(seq.slice(i, i + 3), ['deck_build', 'deck_render', 'deck_check'])
    const pages = (/Pages[^:]*: (.*?)\. See them/.exec(calls.filter((c) => c.name === 'deck_render').at(-1)!.result!)![1]!).split(', ')
    const filesRoot = filesDir(fs.realpathSync(cfg.dataRoot), { id: bot.id, shared: false })
    const gridPng = path.join(filesRoot, pages.at(-1)!)
    const slidePngs = pages.slice(0, -1).filter((p) => fs.existsSync(path.join(filesRoot, p)))
    assert.ok(fs.existsSync(gridPng))
    const viewed = calls.filter((c) => c.name === 'deck_view').map((c) => c.input.page)
    for (const p of pages) assert.ok(viewed.includes(p), `${p} never viewed`)
    const filesList = await (await api(`/api/files?agentId=${bot.id}`)).json() as { id: string; path?: string; name: string }[]
    const pptx = filesList.find((f) => /\.pptx$/i.test(f.name))
    assert.ok(pptx, `no pptx registered: ${JSON.stringify(filesList.map((f) => f.name))}`)
    const dl = Buffer.from(await (await api(`/api/files/${pptx.id}/blob`)).arrayBuffer())
    assert.ok(dl.length > 0 && dl.subarray(0, 2).toString() === 'PK')
    const deckFile = path.join(filesRoot, 'decks', 'cpsc490', 'deck.pptx')
    const pptxSlides = execFileSync('unzip', ['-Z1', deckFile]).toString().split('\n').filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length
    assert.equal(slidePngs.length, pptxSlides)
    assert.equal(pptxSlides, 9)
    const result = { approvalCardsSeen: seen.size, approvalCardsInTranscript: cardsInTranscript, toolSequence: seq, rounds, pngSlides: slidePngs.length, pptxSlides, registeredFile: { id: pptx.id, name: pptx.name }, downloadBytes: dl.length, downloadHeader: dl.subarray(0, 2).toString(), gridPath: gridPng, finalText }
    fs.writeFileSync(path.join(root, 'd4-result.json'), JSON.stringify(result, null, 2))
    console.log(JSON.stringify(result, null, 2))
    assert.equal(seen.size, 0)
    assert.equal(cardsInTranscript, 0)
  } finally {
    server.close()
    ctx.plugins.stop(); ctx.scheduler.stop()
    if (!ROOT_KEEP) fs.rmSync(root, { recursive: true, force: true })
  }
})
