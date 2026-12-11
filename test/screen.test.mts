// The screen reader against screens recorded from a real Claude Code (scripts/capture.mts).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { clock, deadline, formKeys, keysFor, modalUp, promptDetail, readScreen } from '../shared/screen.mts'
import { readFileSync as readText, readdirSync } from 'node:fs'

const fx = (name: string): string[] =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url), 'utf8')) as string[]
const labels = (name: string) => readScreen(fx(name)).prompt?.choices.map((c) => c.label)

test('bash permission: numbered choices, command in the body', () => {
  const p = readScreen(fx('bash-permission')).prompt!
  assert.equal(p.title, 'Bash command')
  assert.equal(p.question, 'Do you want to proceed?')
  assert.ok(p.body.some((l) => l.includes('date > now.txt')))
  assert.deepEqual(p.choices.map((c) => c.n), ['1', '2', '3', '4'])
  assert.equal(p.choices[3].label, 'No')
  assert.equal(p.cursor, 0)
  assert.deepEqual(keysFor(p, p.choices[3]), ['4'])
})

test('write permission: wrapped choice keeps its tail as description', () => {
  const p = readScreen(fx('write-permission')).prompt!
  assert.equal(p.title, 'Create file')
  assert.equal(p.question, 'Do you want to create hello.txt?')
  assert.equal(p.choices.length, 3)
  assert.equal(p.choices[1].desc, '(shift+tab)')
})

test('question: descriptions and "type something else"', () => {
  const p = readScreen(fx('question')).prompt!
  assert.equal(p.question, 'Which color do you prefer?')
  assert.equal(p.title, 'Ask · Color')
  assert.deepEqual(p.body, [])
  assert.deepEqual(p.choices.map((c) => c.label), ['Red', 'Green', 'Blue', 'Type something else'])
  assert.equal(p.choices[0].desc, 'Choose red.')
  assert.ok(p.choices[3].other)
  assert.equal(p.multi, false)
  assert.deepEqual(keysFor(p, p.choices[3], 'purple'), ['\x1b[B', '\x1b[B', '\x1b[B', 'purple', '\r'])
})

test('multi-select: checkboxes, digits toggle, submit by arrows', () => {
  const p = readScreen(fx('question-multi')).prompt!
  assert.equal(p.multi, true)
  assert.deepEqual(p.choices.map((c) => c.label), ['Apple', 'Banana', 'Cherry', 'Date', 'Type something else', 'Submit'])
  assert.deepEqual(p.choices.slice(0, 4).map((c) => c.checked), [false, false, false, false])
  const t = readScreen(fx('multi-toggled')).prompt!
  assert.deepEqual(t.choices.map((c) => c.checked).slice(0, 4), [false, true, false, false])
  const submit = t.choices.find((c) => c.submit)!
  assert.deepEqual(keysFor(t, t.choices[2]), ['3'])
  assert.deepEqual(keysFor(t, submit), ['\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\x1b[B', '\r'])
  const s = readScreen(fx('multi-submit')).prompt!
  assert.equal(s.cursor, 5)
  assert.ok(s.choices[5].submit)
})

test('plan approval: the plan is the body', () => {
  const p = readScreen(fx('plan')).prompt!
  assert.equal(p.question, 'Would you like to proceed?')
  assert.ok(p.body.some((l) => l.includes('Plan: Add "Hello" to README.md')))
  assert.equal(p.choices[0].label, 'Yes, and use auto mode')
  assert.equal(p.choices.length, 3)
})

test('folder trust: no numbers, cursor on "No"', () => {
  const p = readScreen(fx('trust')).prompt!
  assert.deepEqual(p.choices.map((c) => c.label), ['No, exit', 'Yes, I trust this folder'])
  assert.equal(p.title, 'Accessing workspace:')
  assert.deepEqual(keysFor(p, p.choices[1]), ['\x1b[B', '\r'])
})

test('typed free text and cursor on the last choice', () => {
  const o = readScreen(fx('other-cursor')).prompt!
  assert.equal(o.cursor, 3)
  assert.equal(labels('other-typed')?.[3], 'purple')
})

test('working and idle screens have no prompt', () => {
  const w = readScreen(fx('spinner'))
  assert.equal(w.prompt, null)
  assert.match(w.working ?? '', /^Channeling…/)
  assert.equal(w.mode, 'manual')
  assert.equal(w.effort, 'medium')
  const i = readScreen(fx('idle'))
  assert.equal(i.prompt, null)
  assert.equal(i.working, null)
})

test('a question that wraps onto two lines stays one question', () => {
  const p = readScreen(fx('ask-wrapped')).prompt
  assert.equal(p?.question, 'The upload test failed in 3 of the last 10 CI runs. How should we handle it?')
  assert.equal(p?.title, 'Ask · Upload test')
  assert.deepEqual(p?.body, [])
})

// The screens below are reconstructed from Claude Code 2.1.33x's dialog layout, not recorded: a prompt taller than
// the terminal, with the reason box, the auto mode countdown and the "↑ N more lines" note in a free row.

test('a prompt taller than the screen: choices, a guessed title, the reason and the countdown', () => {
  const last = `print(f"done: {len(drop)} removed, {len(keep)} kept, newest is {keep[0].name if keep else 'none'} in {root}")`
  // The script's last print wraps onto two rows at 80 columns and fits one at 120.
  for (const [name, rows] of [['long-bash-80', 2], ['long-bash-120', 1]] as const) {
    const p = readScreen(fx(name)).prompt
    assert.ok(p, name)
    assert.deepEqual(p.choices.map((c) => [c.n, c.label]), [['1', 'Yes'], ['2', 'No']], name)
    assert.deepEqual(keysFor(p, p.choices[0]), ['1'])
    assert.equal(p.question, 'Do you want to proceed?')
    assert.equal(p.title, 'Bash command', name)
    assert.equal(p.cut, true)
    assert.ok((p.hidden ?? 0) > 1)
    // The body is what is left of the command; the box and the countdown are read apart.
    assert.equal(p.body.at(-1), 'EOF')
    assert.equal(p.body.slice(-1 - rows, -1).join(''), last, name)
    assert.ok(!p.body.some((l) => /Claude Code/.test(l)), name)
    assert.match(p.reason ?? '', /^Claude Code can't be sure it read this command the way the shell will, so it can't rule out a dangerous removal\. .* what it does\.$/)
    assert.deepEqual(p.autoBlock, { ms: 96_000, about: false })
    assert.equal(p.from, null)
    // A row from the middle of a script says less than why Claude Code asks.
    assert.match(promptDetail(p) ?? '', /^Claude Code can't be sure/)
  }
})

test('the scroll note alone: a prompt whose title is still on screen keeps it', () => {
  const p = readScreen(fx('scroll-one-line')).prompt!
  assert.equal(p.hidden, 1)
  assert.equal(p.cut, false)
  assert.equal(p.title, 'Bash command')
  assert.equal(p.body[0], 'Clean old build caches')
  assert.equal(p.choices.length, 2)
  assert.equal(promptDetail(p), 'Clean old build caches')
})

test("a subagent's prompt says which agent asks", () => {
  const p = readScreen(fx('subagent-bash')).prompt!
  assert.equal(p.title, 'Bash command')
  assert.equal(p.from, 'the general-purpose agent')
  assert.ok(p.body.some((l) => l.includes('rm -rf "$CACHE_DIR"/old')))
  assert.equal(p.choices.length, 2)
  // Beside a long title it gets its own row; the countdown in rounded minutes is the screen reader form.
  const f = readScreen(fx('denial-fallback')).prompt!
  assert.equal(f.title, 'Bash command')
  assert.equal(f.from, 'a subagent')
  assert.equal(f.body[0], 'Rebuild the bundle')
  assert.match(f.reason ?? '', /^Auto mode needs your confirmation for this command\. 3 consecutive actions were blocked\./)
  assert.deepEqual(f.autoBlock, { ms: 120_000, about: true })
  // With the title cut off, the hint to stop background agents is all that is left.
  const cut = fx('long-bash-80').map((l) => l.replace('Tab to amend · Esc to cancel', 'Tab to amend · ctrl+x ctrl+k twice to stop background agents · Esc to cancel'))
  assert.equal(readScreen(cut).prompt?.from, 'a background agent')
})

test('a hint row cut before "Esc to cancel" still ends a prompt', () => {
  const p = readScreen(fx('background-cut-80')).prompt
  assert.deepEqual(p?.choices.map((c) => c.label), ['Yes', 'No'])
  assert.equal(p?.from, 'a background agent')
  assert.equal(p?.title, 'Bash command')
})

test('other prompts cut at the top: choices parse, the title is generic', () => {
  // The recorded screens with their rule, title and a few rows scrolled away and the note in the row above the hints.
  const cut = (name: string, rows: number): string[] => {
    const l = fx(name)
    const top = l.findIndex((x) => /^\s*[─▔]{20,}\s*$/.test(x))
    const rest = l.slice(top + rows)
    const blank = rest.findLastIndex((x, k) => !x.trim() && k < rest.length - 1)
    rest[blank] = ` ↑ ${top + rows} more lines`
    return rest
  }
  const w = readScreen(cut('write-permission', 3)).prompt!
  assert.equal(w.title, 'Permission')
  assert.equal(w.cut, true)
  assert.equal(w.question, 'Do you want to create hello.txt?')
  assert.deepEqual(w.choices.map((c) => c.n), ['1', '2', '3'])
  assert.deepEqual(w.body, [' 1 hi there'])
  const p = readScreen(cut('plan', 4)).prompt!
  assert.equal(p.title, 'Permission')
  assert.equal(p.question, 'Would you like to proceed?')
  assert.deepEqual(p.choices.map((c) => c.label), ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change'])
  assert.ok(p.body.some((l) => l.includes('Plan: Add "Hello" to README.md')))
})

test('recorded prompts have no reason, countdown or agent', () => {
  for (const name of ['bash-permission', 'write-permission', 'question', 'plan', 'trust']) {
    const p = readScreen(fx(name)).prompt!
    assert.equal(p.cut, false, name)
    assert.equal(p.reason, null, name)
    assert.equal(p.autoBlock, null, name)
    assert.equal(p.from, null, name)
  }
  assert.equal(promptDetail(readScreen(fx('bash-permission')).prompt!), 'Write current date into now.txt')
})

test('the deadline holds still while the countdown ticks, and moves when it starts again', () => {
  const p = readScreen(fx('long-bash-80')).prompt!
  const first = deadline(p, null, 1_000_000)
  assert.deepEqual(first, { at: 1_096_000, about: false })
  // A second later the screen says 1:35: the same deadline, so the session does not change.
  assert.equal(deadline({ ...p, autoBlock: { ms: 95_000, about: false } }, first, 1_001_000), first)
  assert.deepEqual(deadline({ ...p, autoBlock: { ms: 120_000, about: false } }, first, 1_010_000), { at: 1_130_000, about: false })
  assert.equal(deadline({ ...p, autoBlock: null }, first), null)
  assert.equal(clock(96_000), '1:36')
  assert.equal(clock(4_200), '0:05')
})

// Claude Code 2.1.341 writes the key names of a dialog's hint row in lower case ("enter to confirm · esc to cancel").
// The cc345-* screens are recorded from 2.1.345 through a stand-in API, with paths and prompts replaced.

test('2.1.345 folder trust: lower-case hints, no numbers, arrows and Enter pick', () => {
  const p = readScreen(fx('cc345-trust')).prompt!
  assert.equal(p.title, 'Accessing workspace:')
  assert.deepEqual(p.body[0], '/home/demo/projects/acme')
  assert.deepEqual(p.choices.map((c) => [c.n, c.label]), [[null, 'No, exit'], [null, 'Yes, I trust this folder']])
  assert.equal(p.cursor, 0)
  assert.deepEqual(keysFor(p, p.choices[1]), ['\x1b[B', '\r'])
  assert.deepEqual(keysFor(p, p.choices[0]), ['\r'])
  // In a short terminal Claude Code drops the blank rows; the dialog reads the same.
  const s = readScreen(fx('cc345-trust-short')).prompt!
  assert.equal(s.title, 'Accessing workspace:')
  assert.deepEqual(s.choices.map((c) => c.label), ['No, exit', 'Yes, I trust this folder'])
  assert.equal(s.cut, false)
})

test('2.1.345 permission, plan and question dialogs read as before', () => {
  const b = readScreen(fx('cc345-bash')).prompt!
  assert.equal(b.title, 'Bash command')
  assert.equal(b.question, 'Do you want to proceed?')
  assert.deepEqual(b.body, ['Remove the build cache', '', 'rm -rf build/cache'])
  assert.deepEqual(b.choices.map((c) => c.n), ['1', '2', '3', '4'])
  assert.deepEqual(keysFor(b, b.choices[3]), ['4'])
  assert.equal(promptDetail(b), 'Remove the build cache')
  const w = readScreen(fx('cc345-write')).prompt!
  assert.equal(w.title, 'Create file')
  assert.equal(w.question, 'Do you want to create notes.txt?')
  assert.equal(w.choices[1].desc, '(shift+tab)')
  const p = readScreen(fx('cc345-plan')).prompt!
  assert.equal(p.title, 'Ready to code?')
  assert.equal(p.question, 'Would you like to proceed?')
  assert.ok(p.body.some((l) => l.includes('Plan: add a greeting')))
  assert.deepEqual(p.choices.map((c) => c.label), ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change'])
  const x = readScreen(fx('cc345-plan-exit')).prompt!
  assert.equal(x.title, 'Exit plan mode?')
  assert.deepEqual(x.choices.map((c) => c.label), ['Yes, and switch to default (ask each time) for this session', 'No'])
  const q = readScreen(fx('cc345-ask')).prompt!
  assert.equal(q.title, 'Ask · Color')
  assert.equal(q.question, 'Which colour should the button use?')
  assert.deepEqual(q.choices.map((c) => c.label), ['Blue', 'Green', 'Type something else'])
  assert.equal(q.cursor, 0)
  const m = readScreen(fx('cc345-multi')).prompt!
  assert.equal(m.multi, true)
  assert.deepEqual(m.choices.map((c) => c.checked), [true, false, false, null])
  assert.ok(m.choices[3].submit)
  for (const name of ['cc345-trust', 'cc345-bash', 'cc345-write', 'cc345-plan', 'cc345-ask']) {
    const r = readScreen(fx(name)).prompt!
    assert.equal(r.cut, false, name)
    assert.equal(r.reason, null, name)
    assert.equal(r.from, null, name)
  }
})

test('2.1.345 working screen: "esc to interrupt" is no prompt', () => {
  const w = readScreen(fx('cc345-spinner'))
  assert.equal(w.prompt, null)
  assert.equal(w.working, 'Stewing…')
  assert.equal(w.mode, 'accept edits')
  assert.equal(w.effort, 'high')
})

test('every recorded prompt reads the same with its hint row in lower case', () => {
  const names = ['bash-permission', 'write-permission', 'question', 'question-multi', 'multi-toggled', 'multi-submit', 'plan', 'trust', 'other-cursor', 'ask-wrapped', 'long-bash-80', 'long-bash-120', 'scroll-one-line', 'subagent-bash', 'denial-fallback', 'background-cut-80']
  for (const name of names) {
    const l = fx(name)
    const before = readScreen(l).prompt
    assert.ok(before, name)
    const foot = l.findLastIndex((x) => /\b(?:Esc|Enter|Space|Tab) to /.test(x))
    const lower = l.map((x, k) => (k === foot ? x.replace(/\b(Esc|Enter|Space|Tab)\b/g, (w) => w.toLowerCase()) : x))
    assert.notDeepEqual(lower, l, name)
    assert.deepEqual(readScreen(lower).prompt, before, name)
  }
})

// ---- Claude Code's own dialogs (2.1.345) ------------------------------------------------------------------------

test('auto mode setup: a form with a select, two switches and Continue, at 110 and 70 columns', () => {
  for (const name of ['cc345-automode-setup', 'cc345-automode-setup-70']) {
    const st = readScreen(fx(name))
    assert.equal(st.prompt, null, `${name}: the prompt reader stops at the blank row before Continue`)
    const f = st.form!
    assert.equal(f.title, 'Teach auto mode about your environment?', name)
    assert.match(f.body.join(' '), /Claude Code reads this project/, name)
    assert.deepEqual(
      f.rows.map((r) => [r.label, r.value, r.control]),
      [
        ['How you use Claude here', 'Mixed', 'select'],
        ['Also scan shell history', 'on', 'toggle'],
        ['Also scan your other repos', 'off', 'toggle'],
        ['Continue', null, 'action']
      ],
      name
    )
    assert.equal(f.cursor, 1, `${name}: it opens on the first switch`)
    assert.equal(st.dialog, null)
    assert.ok(modalUp(st))
  }
  // With the cursor on the select Claude Code draws "‹ Mixed ›"; on Continue the hint says "enter to continue".
  const sel = readScreen(fx('cc345-automode-setup-select')).form!
  assert.equal(sel.cursor, 0)
  assert.deepEqual(sel.rows[0], { i: 0, label: 'How you use Claude here', value: 'Mixed', control: 'select' })
  const cont = readScreen(fx('cc345-automode-setup-continue')).form!
  assert.equal(cont.cursor, 3)
  assert.deepEqual(cont.rows.map((r) => r.value), ['Mixed', 'off', 'on', null])
})

test('auto mode setup: keys move with the arrows, then Space, Enter or one step of the select', () => {
  const f = readScreen(fx('cc345-automode-setup')).form!
  assert.deepEqual(formKeys(f, f.rows[1]), [' '])
  assert.deepEqual(formKeys(f, f.rows[2]), ['\x1b[B', ' '])
  assert.deepEqual(formKeys(f, f.rows[3]), ['\x1b[B', '\x1b[B', '\r'])
  assert.deepEqual(formKeys(f, f.rows[0], 1), ['\x1b[A', '\x1b[C'])
  assert.deepEqual(formKeys(f, f.rows[0], -1), ['\x1b[A', '\x1b[D'])
})

test('a dialog the reader does not know: its title, text and hints, so LARP shows it and types nothing', () => {
  const d = readScreen(fx('cc345-automode-unchecked')).dialog!
  assert.equal(d.title, "Auto mode can't check actions in this session")
  assert.match(d.body.join('\n'), /safety check runs on the server/)
  assert.equal(d.hint, 'enter to stay in auto mode · shift+tab to leave for accept edits mode and stop · esc to cancel')
  assert.equal(readScreen(fx('cc345-automode-unchecked')).prompt, null)
  // /permissions, which LARP opens for the user to review what auto mode blocked, is a dialog too.
  assert.match(readScreen(fx('cc345-permissions')).dialog!.hint, /esc to close/)
  // The setup's proposal review has numbered-free choices the prompt reader knows.
  const review = readScreen(fx('cc345-automode-review'))
  assert.deepEqual(review.prompt?.choices.map((c) => c.label), ['Looks good — save it', 'Discard and exit'])
  assert.equal(review.dialog, null)
})

test('no dialog under the input box: idle, working, voice and every recorded prompt', () => {
  for (const name of ['idle', 'spinner', 'cc345-spinner', 'cc345-blocked-resumed']) {
    const st = readScreen(fx(name))
    assert.equal(st.form, null, name)
    assert.equal(st.dialog, null, name)
  }
  const voice = new URL('fixtures/voice/2.1.341/', import.meta.url)
  for (const f of readdirSync(voice).filter((x) => x.endsWith('.txt'))) {
    const st = readScreen(readText(new URL(f, voice), 'utf8').split('\n'))
    assert.equal(modalUp(st), false, f)
  }
  for (const f of readdirSync(new URL('fixtures/', import.meta.url)).filter((x) => x.endsWith('.json'))) {
    const rows = JSON.parse(readText(new URL(`fixtures/${f}`, import.meta.url), 'utf8')) as unknown
    if (!Array.isArray(rows) || !rows.every((r) => typeof r === 'string')) continue
    const st = readScreen(rows)
    if (st.prompt) assert.equal(st.form ?? st.dialog ?? null, null, `${f}: a prompt is never also a form or dialog`)
  }
})
