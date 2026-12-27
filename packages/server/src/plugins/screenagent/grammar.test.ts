import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confirmedLine, describe, keyName, toComputer } from './actions.js'
import { isRejected, LineParser, parseLine, type Command } from './grammar.js'
import { elementsOf, feedbackOf } from './loop.js'
import { systemPrompt } from './prompt.js'

const O = { width: 1280, height: 800 }
const cmd = (line: string, o = O): Command => { const p = parseLine(line, o); assert.ok(p && !isRejected(p), `${line} -> ${JSON.stringify(p)}`); return p as Command }
const why = (line: string, o: Parameters<typeof parseLine>[1] = O): string => { const p = parseLine(line, o); assert.ok(p && isRejected(p), line); return p.reason }

test('grammar: every acting verb parses, with the forms models actually write', () => {
  assert.deepEqual(cmd('click 640 300'), { verb: 'click', x: 640, y: 300, button: 'left', count: 1, raw: 'click 640 300' })
  assert.equal(cmd('click 10 20 right').verb === 'click' && (cmd('click 10 20 right') as { button: string }).button, 'right')
  assert.equal((cmd('click 10 20 x2') as { count: number }).count, 2)
  assert.equal((cmd('double 10 20') as { count: number }).count, 2)
  assert.equal((cmd('- click(10, 20)') as { x: number }).x, 10)
  assert.equal((cmd('1. `click 10, 20`') as { y: number }).y, 20)
  assert.deepEqual(toComputer(cmd('drag 1 2 3 4')), [{ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] }])
  assert.deepEqual(toComputer(cmd('scroll 600 400 0 300')), [{ action: 'scroll', coordinate: [600, 400], scroll_direction: 'down', scroll_amount: 3 }])
  assert.deepEqual(toComputer(cmd('scroll 600 400 0 -50')), [{ action: 'scroll', coordinate: [600, 400], scroll_direction: 'up', scroll_amount: 1 }])
  assert.deepEqual(toComputer(cmd('type "hello\\nworld"')), [{ action: 'type', text: 'hello\nworld' }])
  assert.deepEqual(toComputer(cmd('type “smart quotes”')), [{ action: 'type', text: 'smart quotes' }])
  assert.deepEqual(toComputer(cmd('press ctrl+l')), [{ action: 'key', text: 'ctrl+l' }])
  assert.deepEqual(toComputer(cmd('press “ctrl+l”')), [{ action: 'key', text: 'ctrl+l' }])
  assert.deepEqual(toComputer(cmd('press return')), [{ action: 'key', text: 'Return' }])
  assert.deepEqual(toComputer(cmd('press cmd+shift+t')), [{ action: 'key', text: 'super+shift+t' }])
  assert.deepEqual(toComputer(cmd('hold shift')), [{ action: 'key_down', text: 'shift' }])
  assert.deepEqual(toComputer(cmd('release shift')), [{ action: 'key_up', text: 'shift' }])
  assert.deepEqual(toComputer(cmd('hold mouse')), [{ action: 'mouse_down', button: 'left' }])
  assert.deepEqual(toComputer(cmd('release mouse right')), [{ action: 'mouse_up', button: 'right' }])
  assert.deepEqual(toComputer(cmd('wait 500')), [{ action: 'wait', duration: 0.5 }])
  assert.equal((cmd('wait 99999') as { ms: number }).ms, 10_000)
  assert.equal((cmd('done "all set"') as { text: string }).text, 'all set')
  assert.equal((cmd('done') as { text: string }).text, '')
  assert.equal((cmd('say I need the password') as { text: string }).text, 'I need the password')
  assert.deepEqual(cmd('inspect 0 0 100 50'), { verb: 'inspect', x: 0, y: 0, width: 100, height: 50, raw: 'inspect 0 0 100 50' })
})

test('grammar: quoted text is taken whole or the line is refused, never up to a quote inside it', () => {
  const said = (line: string): string => (cmd(line) as { text: string }).text
  const el = { ...O, elements: new Set([3]) }
  for (const verb of ['done', 'say', 'note']) {
    assert.equal(said(`${verb} "The title is “Example Domain”."`), 'The title is “Example Domain”.')
    assert.equal(said(`${verb} "The title is "Example Domain"."`), 'The title is "Example Domain".')
    assert.equal(said(`${verb} "The title is \\"Example Domain\\"."`), 'The title is "Example Domain".')
    assert.equal(said(`${verb} “Which one: “Work” or “Home”?”`), 'Which one: “Work” or “Home”?')
    assert.equal(said(`${verb} 'it’s open'`), 'it’s open')
    assert.equal(said(`${verb} "all set" (both pages)`), '"all set" (both pages)') // nothing the planner wrote is dropped
    assert.match(why(`${verb} "The title is Exam`), /closed on one line/) // the end is missing
    assert.equal(said(`${verb} "${'x'.repeat(700)}"`), `${'x'.repeat(599)}…`) // a cut shows
  }
  for (const [line, want] of [['"She said “hello” and left"', 'She said “hello” and left'], ["'it’s fine'", 'it’s fine'], ['"“Hello”"', '“Hello”'], ['"say \\"hi\\" now"', 'say "hi" now'], ['“smart quotes”', 'smart quotes'], ['„Hallo“', 'Hallo'], ["\"it's fine\"", "it's fine"]] as const) {
    assert.deepEqual(toComputer(cmd(`type ${line}`)), [{ action: 'type', text: want }], line)
    const p = parseLine(`type #3 ${line}`, el)
    assert.ok(p && !isRejected(p) && p.verb === 'el_type' && p.text === want, line)
  }
  for (const line of ['"say "hi" now"', '"hello" and press return', '"hello" # greeting', "'it's fine'", '“a” and “b”', '"mixed”', '"cut']) {
    assert.match(why(`type ${line}`), /quotes/, line)
    assert.match(why(`type #3 ${line}`, el), /^type #N .*quotes/, line)
  }
})

test('grammar: a backslash in a text to type is one of the four pairs or the line is refused; the text typed is never another one', () => {
  const el = { ...O, elements: new Set([3]) }
  const typed = (line: string): string => { const p = parseLine(line, el); assert.ok(p && !isRejected(p) && 'text' in p, `${line} -> ${JSON.stringify(p)}`); return p.text }
  for (const bad of [String.raw`"rm old\ report.txt"`, String.raw`"\d+"`, String.raw`"C:\Users\bob"`, String.raw`"C:\Users\new"`, String.raw`"cost: \$5"`, String.raw`"a\r"`,
    // A quote that needs no backslash here: it may be the shell's own.
    String.raw`"echo 'it'\''s'"`, String.raw`'curl -d "{\"a\":1}"'`]) {
    assert.match(why(`type ${bad}`), /^type has a backslash .*write \\\\ for a backslash/, bad)
    assert.match(why(`type #3 ${bad}`, el), /^type #N has a backslash/, bad)
  }
  for (const [line, want] of [
    [String.raw`"rm old\\ report.txt"`, String.raw`rm old\ report.txt`], [String.raw`"\\d+"`, String.raw`\d+`], [String.raw`"C:\\Users\\new"`, String.raw`C:\Users\new`], [String.raw`"C:\\"`, 'C:\\'],
    [String.raw`"a\tb\nc"`, 'a\tb\nc'], [String.raw`"echo 'it'\\''s'"`, String.raw`echo 'it'\''s'`], [String.raw`"say \"hi\""`, 'say "hi"'], [String.raw`'it\'s fine'`, "it's fine"], [String.raw`“say \"hi\" and \”bye\””`, 'say "hi" and ”bye”'],
  ] as const) for (const verb of ['type', 'type #3']) assert.equal(typed(`${verb} ${line}`), want, `${verb} ${line}`)
  // Text for the owner is not typed anywhere: it is shown, with nothing dropped but the backslash of a quote.
  for (const verb of ['done', 'say', 'note']) {
    assert.equal(typed(String.raw`${verb} "The pattern is \d+ in C:\Users"`), String.raw`The pattern is \d+ in C:\Users`)
    assert.equal(typed(String.raw`${verb} "it\'s open"`), "it's open")
  }
  assert.match(systemPrompt({ elements: true }), /\\\\ for a backslash/) // the planner is told the rule before it breaks it
  // What it reads back as "confirmed" is a line it may write again.
  const again = confirmedLine(cmd(String.raw`type "a\\d \"b\""`))
  assert.deepEqual([again, typed(again)], [String.raw`type "a\\d \"b\""`, String.raw`a\d "b"`])
})

test('grammar: press takes the plus key, and refuses a line with a key missing', () => {
  for (const [line, want] of [['press ctrl++', 'ctrl+plus'], ['press ctrl+shift++', 'ctrl+shift+plus'], ['press “ctrl++”', 'ctrl+plus'], ['press ctrl + +', 'ctrl+plus'], ['press +', 'plus'], ['press ctrl+plus', 'ctrl+plus'], ['press ctrl+-', 'ctrl+minus']]) {
    assert.deepEqual(toComputer(cmd(line!)), [{ action: 'key', text: want }], line)
  }
  assert.equal(describe(cmd('press ctrl++')), 'Press ctrl+plus')
  for (const line of ['press ctrl+', 'press +l', 'press ctrl++l', 'press ++', 'press ctrl+++', 'press']) assert.match(why(line), /^press needs KEY or KEY\+KEY/, line)
})

test('grammar: a word an action would not carry out refuses the line', () => {
  const el = { ...O, elements: new Set([3]) }
  for (const line of ['click #3 right', 'click #3 x2', 'press #3 twice', 'focus #3 "Save"']) assert.match(why(line, el), /nothing after the number/, line)
  assert.deepEqual(toComputer(cmd('press #3.', el)), [{ action: 'press_element', element: 3 }])
  for (const line of ['drag 1 2 3 4 right', 'move 1 2 3', 'scroll 1 2 0 300 down', 'inspect 0 0 100 50 x2', 'hold mouse left now']) assert.match(why(line), /nothing after/, line)
  assert.match(why('wait 2 seconds'), /milliseconds/)
  assert.equal((cmd('wait 500 ms') as { ms: number }).ms, 500)
})

test('grammar: coordinates scale back to the real screen', () => {
  assert.deepEqual(toComputer(cmd('click 320 200', { width: 640, height: 400 }), 2), [{ action: 'left_click', coordinate: [640, 400] }])
})

test('grammar: prose is ignored, a verb with bad arguments is rejected with a reason', () => {
  for (const prose of ['', '```', 'I will now open the browser.', 'Sure! Here are the commands:', 'open the settings page', '# plan']) assert.equal(parseLine(prose, O), undefined, prose)
  assert.match(why('click 5000 20'), /inside the 1280x800/)
  assert.match(why('click on the Search button'), /needs X Y/)
  // Prose that starts with a verb never types: the text must be quoted.
  assert.match(why('type the name into the field'), /quotes/)
  assert.match(why('type "unterminated'), /quotes/)
  assert.match(why('press the big button'), /press needs/)
  assert.match(why('hold a b'), /one key/)
  assert.match(why(`type "${'x'.repeat(2001)}"`), /2000/)
  assert.throws(() => toComputer(cmd('press hyperkey')), /unknown key/)
  assert.throws(() => toComputer(cmd('hold a')), /modifier/)
})

test('grammar: voice, overlay and Mac-app verbs are refused by name', () => {
  assert.match(why('task add "buy milk"'), /no task list/)
  assert.match(why('point "Click the Apply button"'), /pointer lane/)
  assert.match(why('open "Safari"'), /not available/)
  assert.match(why('open “Safari”'), /not available/)
  assert.match(why('box 1 2 3 4 "here"'), /drawing/)
  assert.match(why('answer "it is 4"'), /say/)
})

test('grammar: element lines need the list the planner was shown', () => {
  assert.match(why('press #3'), /no element list/)
  const o = { ...O, elements: new Set([3, 7]) }
  assert.deepEqual(toComputer(cmd('press #3', o)), [{ action: 'press_element', element: 3 }])
  assert.deepEqual(toComputer(cmd('click #7', o)), [{ action: 'press_element', element: 7 }])
  assert.deepEqual(toComputer(cmd('type #7 "hi"', o)), [{ action: 'type_element', element: 7, text: 'hi' }])
  assert.deepEqual(toComputer(cmd('focus #3', o)), [{ action: 'focus_element', element: 3 }])
  assert.match(why('press #9', o), /no element #9/)
  assert.match(why('scroll #3', o), /does not take an element/)
})

test('LineParser: a command is out the moment its newline arrives; the tail waits for flush', () => {
  const p = new LineParser(O)
  assert.deepEqual(p.feed('click 10'), [])
  assert.equal(p.feed(' 20\npress ret').length, 1)
  assert.equal(p.feed('urn\nI am thinking\n').length, 1)
  assert.deepEqual(p.prose, ['I am thinking'])
  assert.equal(p.feed('done "ok"').length, 0)
  assert.equal(p.flush().length, 1)
  assert.equal(p.flush().length, 0)
})

test('actions: key names and labels', () => {
  assert.equal(keyName('Enter'), 'Return')
  assert.equal(keyName('f5'), 'F5')
  assert.equal(keyName('='), 'equal')
  assert.equal(keyName('nope'), undefined)
  assert.equal(describe(cmd(`type "${'a'.repeat(40)}"`)), `Type "${'a'.repeat(24)}…"`)
  assert.equal(describe(cmd('click 1 2 x2')), 'Double-click (1, 2)')
  assert.equal(describe(cmd('type "example.com\\n"')), 'Type "example.com\\n"') // a line break is spelled out, never printed
})

test('elementsOf / feedbackOf: read the computer tool result', () => {
  const text = 'Done: Click (1, 2). A fresh screenshot is attached.\nWhat changed:\nTitle: "a" → "b"\nBefore your next action, state its expected result in "expect".\nLook #2\n[1] button Search\n[12] textbox Query'
  const e = elementsOf(text)
  assert.deepEqual([...e.ids], [1, 12])
  assert.equal(e.text, '[1] button Search\n[12] textbox Query')
  assert.equal(feedbackOf(text), 'What changed: Title: "a" → "b"')
  assert.equal(feedbackOf('Done: x.'), '')
})
