// @vitest-environment jsdom
// Ask AI's PROBE rounds: the block is read, its Debug.Print lines go into a copy (never the project), the copy runs with the input
// the block asks for, and the report says what happened in order; in the conversation the report goes back to the model.
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import { askAi } from '../../src/ai/askDialog';
import { debugText, PROBE_FORMAT } from '../../src/ai/debugMode';
import { applyProbe, findProbe, keyCode, probeFollowUp, runProbe, splitExprs } from '../../src/ai/debugProbe';
import { registerAiOptionsTab } from '../../src/ai/optionsTab';
import { lastPower } from '../../src/ai/requestDialog';
import type { Backend } from '../../src/backend/backend';
import { IdeState } from '../../src/ide/ideState';
import { newControl, newForm, newProject } from '../../src/model/controls';

beforeAll(() => registerAiOptionsTab({ loadSettings: async () => null, saveSettings: async () => {}, aiListModels: async () => [] } as any));
afterEach(() => { document.body.innerHTML = ''; lastPower.effort = 'normal'; lastPower.mode = 'change'; });

const CODE = [
  'Option Explicit',
  'Private gTotal As Long',
  'Private Sub Form_Load()',
  '    gTotal = 0',
  'End Sub',
  'Private Sub cmdAdd_Click()',
  '    AddTo 1',
  '    lblTotal.Caption = CStr(gTotal)',
  'End Sub',
  'Private Sub AddTo(ByVal n As Long)',
  '    gTotal = gTotal + n * 2',
  'End Sub',
].join('\n');

/** A form whose Add button adds 2 instead of 1. */
function adder(code = CODE) {
  const p = newProject();
  const f = newForm('Form1', code);
  p.forms = [f];
  p.startupForm = 'Form1';
  const b = newControl(f, 'CommandButton', { left: 120, top: 120, width: 1200, height: 400 }, null);
  b.name = 'cmdAdd'; b.props.Caption = 'Add';
  const l = newControl(f, 'Label', { left: 120, top: 720, width: 1200, height: 300 }, null);
  l.name = 'lblTotal';
  f.controls.push(b, l);
  return p;
}
const fast = { warmupMs: 50, stepMs: 50 };

test('findProbe reads every command, skips comments and blank lines, and lists what it did not understand', () => {
  const probe = findProbe([
    'The total looks doubled; let me check.',
    '```',
    'PROBE',
    "trace AddTo   ' with n",
    'print AddTo before "gTotal = gTotal": gTotal, n * 2',
    'print Form1.cmdAdd_Click end: lblTotal.Caption',
    '',
    'do click cmdAdd',
    'type txtName "Ola ""O"""',
    'key Right x3',
    'mouse drag 10, 20 to 30, 40',
    'mouse right 5, 6',
    'wait 500ms',
    'wait 9',
    '? gTotal, Mid("a,b", 1, 2)',
    'jump around',
    'key Hyper',
    'END PROBE',
    'click ignored',
    '```',
  ].join('\n'))!;
  expect(probe.lines.map(l => l.kind)).toEqual(['trace', 'print', 'print', 'click', 'type', 'key', 'mouse', 'mouse', 'wait', 'wait', 'read']);
  expect(probe.lines[1]).toMatchObject({ proc: 'AddTo', at: { before: 'gTotal = gTotal' }, exprs: ['gTotal', 'n * 2'] });
  expect(probe.lines[2]).toMatchObject({ module: 'Form1', proc: 'cmdAdd_Click', at: 'end' });
  expect(probe.lines[4]).toMatchObject({ value: 'Ola "O"' });
  expect(probe.lines[5]).toMatchObject({ code: 39, times: 3 });
  expect(probe.lines[6]).toMatchObject({ button: 1, x: 10, y: 20, to: [30, 40] });
  expect(probe.lines[7]).toMatchObject({ button: 2, x: 5, y: 6 });
  expect(probe.lines.filter(l => l.kind === 'wait').map(l => (l as { ms: number }).ms)).toEqual([500, 5000]);
  expect(probe.lines[10]).toMatchObject({ exprs: ['gTotal', 'Mid("a,b", 1, 2)'] });
  expect(probe.bad).toEqual(['"jump around": not a probe command', '"key Hyper": unknown key Hyper']);
  expect(findProbe('```vb\nPrivate Sub X()\nEnd Sub\n```')).toBeNull();
});

test('splitExprs and keyCode', () => {
  expect(splitExprs('a, f(b, c), "x, y", d')).toEqual(['a', 'f(b, c)', '"x, y"', 'd']);
  expect([keyCode('Right'), keyCode('vbKeySpace'), keyCode('a'), keyCode('7'), keyCode('F2'), keyCode('nope')]).toEqual([39, 32, 65, 55, 113, null]);
});

test('applyProbe adds the lines to a copy, before the matching statement, and maps lines back', () => {
  const p = adder();
  const probe = findProbe('PROBE\ntrace AddTo\nprint AddTo before "gTotal = gTotal": gTotal\nprint Nope start: x\nprint AddTo before "zzz": x\n? gTotal\nEND PROBE')!;
  const a = applyProbe(p, probe, p.forms[0].id);
  expect(p.forms[0].code).toBe(CODE);   // the project is not changed
  const code = a.project.forms[0].code.split('\n');
  const at = code.findIndex(l => l.includes('gTotal = gTotal + n * 2'));
  expect(code[at - 1]).toBe('Debug.Print Chr(2) & "AddTo before ""gTotal = gTotal"":" & " gTotal=" & vbProbeText(gTotal)');
  expect(code[at - 2]).toBe('Debug.Print Chr(2) & "-> AddTo(" & " n=" & vbProbeText(n) & ")"');
  expect(code[at + 1]).toBe('Debug.Print Chr(2) & "<- AddTo"');
  expect(code).toContain('Public Function vbProbeRead1() As String');
  expect(code).toContain('Private Function vbProbeText(v As Variant) As String');
  const map = a.lines.get('form1')!;
  expect(map[at]).toBe(11);
  expect(map[at - 1]).toBeNull();
  expect(a.reads.get(probe.lines.find(l => l.kind === 'read')!)).toEqual([{ expr: 'gTotal', command: '? Form1.vbProbeRead1()' }]);
  expect(a.bad).toEqual(['"print Nope start: x": there is no procedure Nope', '"print AddTo before "zzz": x": no line in AddTo has "zzz"']);
});

test('runProbe runs the copy: traces, prints, clicks and reads come back in order', async () => {
  const p = adder();
  const probe = findProbe('PROBE\ntrace AddTo\nprint cmdAdd_Click end: lblTotal.Caption\nclick cmdAdd\n? gTotal\nclick nothere\nEND PROBE')!;
  const steps: string[] = [];
  const report = await runProbe(p, {} as Backend, document, probe, p.forms[0].id, { ...fast, onStep: s => steps.push(s) });
  expect(report).toContain('What happened when VibeBasic ran your probe (a copy of the program, started with Form1):');
  const lines = report.split('\n');
  const i = lines.indexOf('> click cmdAdd');
  expect(i).toBeGreaterThan(0);
  expect(lines.slice(i + 1, i + 5)).toEqual(['  -> AddTo( n=1)', '  <- AddTo', '  cmdAdd_Click end: lblTotal.Caption="2"', '? gTotal = 2']);
  expect(report).toContain('  (there is no control nothere on Form1)');
  expect(steps).toEqual(['click cmdAdd', 'click nothere']);
  expect(p.forms[0].code).toBe(CODE);
});

test('a run-time error is named at the original line, and one in a probe line is said to be the probe', async () => {
  const bad = CODE.replace('    gTotal = gTotal + n * 2', '    gTotal = gTotal + n * 2\n    gTotal = gTotal \\ 0');
  const p = adder(bad);
  const r1 = await runProbe(p, {} as Backend, document, findProbe('PROBE\ntrace AddTo\nclick cmdAdd\nEND PROBE')!, p.forms[0].id, fast);
  expect(r1).toMatch(/It stopped with run-time error 11 \(Division by zero\) in AddTo, line 12: gTotal = gTotal \\ 0/);
  const p2 = adder();
  const r2 = await runProbe(p2, {} as Backend, document, findProbe('PROBE\nprint AddTo start: 1 \\ 0\nclick cmdAdd\nEND PROBE')!, p2.forms[0].id, fast);
  expect(r2).toContain('in a line your probe added to AddTo');
  // a read that fails says so, and the run goes on
  const r3 = await runProbe(p2, {} as Backend, document, findProbe('PROBE\n? 1 \\ 0, gTotal\nEND PROBE')!, p2.forms[0].id, fast);
  expect(r3).toMatch(/\? 1 \\ 0 = \(error 11: .*\)\n\? gTotal = 0/);
});

test('a block with nothing to run says so; the follow-up says how many probes are left', async () => {
  const p = adder();
  expect(await runProbe(p, {} as Backend, document, findProbe('PROBE\nfoo\nEND PROBE')!, p.forms[0].id, fast))
    .toBe('Your PROBE block had nothing VibeBasic could run.\nNot done: "foo": not a probe command.');
  expect(probeFollowUp('R', 2)).toContain('another PROBE block if you still need to see something (2 left)');
  expect(probeFollowUp('R', 0)).toContain('No more probes: answer with the fix now');
  expect(debugText({ probes: 3 })).toContain(`You may do this up to 3 times.\n${PROBE_FORMAT}`);
  expect(debugText()).not.toContain('PROBE');
});

// the conversation: the model probes, gets the report, then fixes
const FIX = 'AddTo doubles n.\n```vb\nPrivate Sub AddTo(ByVal n As Long)\n    gTotal = gTotal + n\nEnd Sub\n```';
function chat(replies: string[]) {
  return {
    loadSettings: async () => ({ baseUrl: 'http://x/v1', model: 'm', apiKey: '' }),
    saveSettings: async () => {}, aiListModels: async () => [],
    aiChat: vi.fn(async () => replies.shift() ?? FIX),
  } as unknown as Backend & { aiChat: ReturnType<typeof vi.fn> };
}
const btn = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === label);
const msgs = (b: { aiChat: ReturnType<typeof vi.fn> }, call: number) => (b.aiChat.mock.calls[call][3] as { role: string; content: string }[]);
async function askDebug(p: ReturnType<typeof adder>, b: Backend, prompt: string, probes?: string) {
  const s = new IdeState(p);
  const f = p.forms[0];
  s.setActiveView({ kind: 'code', itemId: f.id });
  const w = { getSource: () => f.code, getCursorLine: () => 7, applyChange: vi.fn((a: number, z: number, t: string) => { f.code = f.code.slice(0, a) + t + f.code.slice(z); }) };
  const done = askAi(s, b, { codeWindowFor: () => w as any });
  await vi.waitFor(() => expect(btn('Ask AI')).toBeTruthy());
  const box = document.querySelector('.ai-prompt') as HTMLTextAreaElement;
  box.value = prompt; box.dispatchEvent(new Event('input'));
  if (probes !== undefined) { const sel = document.querySelector('.ai-probes') as HTMLSelectElement; sel.value = probes; sel.dispatchEvent(new Event('change')); }
  // Exercise the model's explicit PROBE independently of automatic runs.
  const automaticRun = document.querySelector<HTMLInputElement>('.ai-debug input[type=checkbox]')!;
  if (automaticRun.checked) automaticRun.click();
  btn('Ask AI')!.click();
  return done;
}

test('Debug mode: a PROBE answer is run, its report goes back, and the fix that follows is shown', async () => {
  const p = adder();
  const b = chat(['I need to see the values.\nPROBE\ntrace AddTo\nclick cmdAdd\n? gTotal\nEND PROBE']);
  const done = askDebug(p, b, 'the total is wrong after one click');
  await vi.waitFor(() => expect(document.body.textContent).toContain('AddTo doubles n.'), { timeout: 8000 });
  expect(b.aiChat).toHaveBeenCalledTimes(2);
  const first = msgs(b, 0);
  expect(first.at(-1)!.content).toContain('You may do this up to 2 times.');
  const second = msgs(b, 1);
  expect(second.at(-2)).toMatchObject({ role: 'assistant', content: expect.stringContaining('PROBE\ntrace AddTo') });
  const report = second.at(-1)!.content;
  expect(report).toContain('> click cmdAdd\n  -> AddTo( n=1)\n  <- AddTo\n? gTotal = 2');
  expect(report).toContain('(1 left)');
  btn('Cancel')?.click();
  await done;
}, 20000);

test('the probe rounds stop at the limit, and None sends no probe instructions', async () => {
  const p = adder();
  const again = 'PROBE\n? gTotal\nEND PROBE';
  const b = chat([again, again, FIX]);
  const done = askDebug(p, b, 'the total is wrong', '1');
  await vi.waitFor(() => expect(b.aiChat).toHaveBeenCalledTimes(2), { timeout: 8000 });
  expect(msgs(b, 1).at(-1)!.content).toContain('No more probes: answer with the fix now');
  // the second PROBE answer is not run: it is shown as the AI's answer
  await vi.waitFor(() => expect(document.body.textContent).toMatch(/AI Answer|AI Suggestion/), { timeout: 8000 });
  expect(b.aiChat).toHaveBeenCalledTimes(2);
  (btn('Close') ?? btn('Cancel') ?? btn('OK'))!.click();
  await done;

  const p2 = adder();
  const b2 = chat([FIX]);
  const done2 = askDebug(p2, b2, 'the total is wrong', '0');
  await vi.waitFor(() => expect(b2.aiChat).toHaveBeenCalled(), { timeout: 8000 });
  expect(msgs(b2, 0).at(-1)!.content).not.toContain('PROBE');
  await vi.waitFor(() => expect(document.body.textContent).toContain('AI Suggestion'), { timeout: 8000 });
  btn('Cancel')!.click();
  await done2;
}, 40000);

test('a program that ends by itself says so, after the last input', async () => {
  const p = adder(CODE.replace('    AddTo 1\n', '    AddTo 1\n    End\n'));
  const r = await runProbe(p, {} as Backend, document, findProbe('PROBE\nclick cmdAdd\n? gTotal\nEND PROBE')!, p.forms[0].id, fast);
  expect(r).toContain('The program ended by itself after "click cmdAdd", without a run-time error');
  expect(r).not.toContain('? gTotal');
});
