// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type Trial, runAndFix, runAndFixAndReport, runTestAndFix, sandboxPath, tryProgram } from '../../src/ai/runAndFix';
import { platform, setPlatform } from '../../src/platform';
import { loadAiSettings } from '../../src/ai/settings';
import type { Backend } from '../../src/backend/backend';
import { BrowserBackend } from '../../src/backend/browserBackend';
import { IdeState } from '../../src/ide/ideState';
import { newControl, newForm, newProject } from '../../src/model/controls';

afterEach(() => { document.body.innerHTML = ''; });

const broken = 'Private Sub Form_Load()\n    Dim x As Double\n    x = 1 / 0\nEnd Sub';
const fixed = 'Private Sub Form_Load()\n    Dim x As Double\n    x = 1 / 2\nEnd Sub';
const errorTrial = (line = 3): Trial => ({ kind: 'error', where: 'when the program started', fix: {
  itemId: '', vars: [{ name: 'x', value: '0' }], lineValues: ['x = 0'],
  error: { number: 11, description: 'Division by zero', compile: false, line, procName: 'Form_Load' } } });

function setup() {
  const p = newProject();
  p.forms = [newForm('Form1', broken)];
  const ide = new IdeState(p);
  const backend = {
    loadSettings: async () => ({ baseUrl: 'http://x/v1', model: 'm', apiKey: '' }),
    aiChat: vi.fn(async () => `\`\`\`vb\n${fixed}\n\`\`\``),
  } as unknown as Backend & { aiChat: ReturnType<typeof vi.fn> };
  return { p, ide, backend, id: p.forms[0].id };
}

test('an error goes to the AI with the failing line\'s values, its fix is applied, the next try passes: one undo step', async () => {
  const { p, ide, backend, id } = setup();
  const trials = [{ ...errorTrial() }, { kind: 'ok' } as Trial];
  (trials[0] as Extract<Trial, { kind: 'error' }>).fix.itemId = id;
  const trial = vi.fn(async () => trials.shift()!);
  const r = await runAndFix(ide, backend, await loadAiSettings(backend), document, { trial });
  expect(r).toEqual({ outcome: 'ok', fixed: 1 });
  const sent = backend.aiChat.mock.calls[0][3] as { content: string }[];
  expect(sent[1].content).toContain('Run-time error 11: Division by zero');
  expect(sent[1].content).toContain('Values on the failing line: x = 0');
  expect(sent[1].content).toContain('The error happened when the program was tried when the program started.');
  expect(p.forms[0].code).toBe(fixed);
  expect(ide.stack.undoLabel).toBe('AI run and fix');
  ide.stack.undo();
  expect(p.forms[0].code).toBe(broken);
  expect(ide.stack.canUndo).toBe(false);
});

test('at most three fixes, then the error still there is reported; all of them are one undo step', async () => {
  const { p, ide, backend, id } = setup();
  let n = 0;
  backend.aiChat.mockImplementation(async () => `\`\`\`vb\nPrivate Sub Form_Load()\n    Dim x As Double\n    x = 1 / ${++n + 1}\nEnd Sub\n\`\`\``);
  const trial = vi.fn(async (): Promise<Trial> => { const t = errorTrial(); if (t.kind === 'error') t.fix.itemId = id; return t; });
  const r = await runAndFix(ide, backend, await loadAiSettings(backend), document, { trial });
  expect(r.outcome).toBe('still failing');
  expect(r.fixed).toBe(3);
  expect(r.detail).toContain('Run-time error 11');
  expect(trial).toHaveBeenCalledTimes(4);
  expect(backend.aiChat).toHaveBeenCalledTimes(3);
  expect(p.forms[0].code).toContain('x = 1 / 4');
  ide.stack.undo();
  expect(p.forms[0].code).toBe(broken);
});

test('Cancel while the program is tried stops at once and changes nothing', async () => {
  const { p, ide, backend } = setup();
  const trial = vi.fn(async (_p: unknown, _b: unknown, _d: unknown, o?: { signal?: AbortSignal }) => {
    [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'Cancel')!.click();
    await new Promise(r => setTimeout(r, 0));
    return o?.signal?.aborted ? { kind: 'cancel' } as Trial : { kind: 'ok' } as Trial;
  });
  const r = await runAndFix(ide, backend, await loadAiSettings(backend), document, { trial });
  expect(r).toEqual({ outcome: 'cancel', fixed: 0 });
  expect(backend.aiChat).not.toHaveBeenCalled();
  expect(p.forms[0].code).toBe(broken);
  expect(ide.stack.canUndo).toBe(false);
});

test('a quiet Wizard trial reports the operation that stopped the test', async () => {
  const { ide } = setup();
  const backend = new BrowserBackend();
  const form = ide.project.forms[0];
  form.controls.push(newControl(form, 'Data', { left: 0, top: 0 }, null));
  form.code = 'Private Sub Form_Load()\n Data1.DatabaseName = "example.db"\n Data1.RecordSource = "Items"\n Data1.Refresh\nEnd Sub';
  const result = await runAndFixAndReport(ide, backend, await loadAiSettings(backend), document, { quiet: true });
  expect(result.outcome).toBe('blocked');
  expect(result.report).toContain('the try stopped there');
  expect(result.report).toContain('A database');
});

test('tryProgram: MsgBox answered, files in a scratch area, Chr(271) after "12" in the box and a click is found with its values', async () => {
  const p = newProject();
  const f = newForm('Form1', [
    'Private Sub Form_Load()',
    '    Open App.Path & "\\log.txt" For Output As #1',
    '    Print #1, "hi"',
    '    Close #1',
    '    MsgBox "Hello"',
    'End Sub',
    'Private Sub cmdGo_Click()',
    '    Dim n As Integer',
    '    n = Val(txtIn.Text)',
    '    lblOut.Caption = Chr(n * 20 + 31)',
    'End Sub',
    'Private Sub cmdExit_Click()',
    '    Unload Me',
    'End Sub',
  ].join('\n'));
  const add = (type: 'TextBox' | 'CommandButton' | 'Label', name: string, caption?: string) => {
    const c = newControl(f, type, { left: 0, top: 0 }, null);
    c.name = name;
    if (caption) c.props.Caption = caption;
    f.controls.push(c);
  };
  add('TextBox', 'txtIn'); add('CommandButton', 'cmdGo', '&Go'); add('CommandButton', 'cmdExit', 'E&xit'); add('Label', 'lblOut');
  p.forms = [f];
  // nothing of the user's disk: every file call on the real backend fails the test
  const touched: string[] = [];
  const base = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : (...a: unknown[]) => { touched.push(String(k)); return Promise.reject(new Error(`${String(k)}(${a.length})`)); }) }) as Backend;
  const t = await tryProgram(p, base, document, { pauseMs: 10 });
  expect(touched.filter(k => /^(fio|fs|setting|write|read)/.test(k))).toEqual([]);
  expect(t.kind).toBe('error');
  if (t.kind !== 'error') return;
  expect(t.fix.error).toMatchObject({ number: 5, line: 10, procName: 'cmdGo_Click' });
  expect(t.fix.itemId).toBe(f.id);
  expect(t.where).toBe('with "12" typed into every text box, then clicking Go');
  expect(t.fix.lineValues?.join(', ')).toContain('n = 12');
  expect(document.body.children).toHaveLength(0);   // the hidden box is gone
});

test('on Windows a try saves and loads files under App.Path with a backslash, as a real run does', async () => {
  const was = platform();
  setPlatform('windows');
  try {
    expect(sandboxPath('C:\\app\\redalert.sav')).toBe('/app/redalert.sav');
    expect(sandboxPath('C:\\')).toBe('/');
    const p = newProject();
    const f = newForm('Form1', [
      'Private Sub Form_Load()',
      '    Dim s As String',
      '    Open App.Path & "\\redalert.sav" For Output As #1',
      '    Print #1, "wave 3"',
      '    Close #1',
      '    If Dir(App.Path & "\\redalert.sav") = "" Then Err.Raise 53',
      '    Open App.Path & "\\redalert.sav" For Input As #1',
      '    Line Input #1, s',
      '    Close #1',
      '    MsgBox s',
      'End Sub',
    ].join('\n'));
    p.forms = [f];
    const touched: string[] = [];
    const base = new Proxy({}, { get: (_t, k) => (k === 'then' ? undefined : (...a: unknown[]) => { touched.push(String(k)); return Promise.reject(new Error(`${String(k)}(${a.length})`)); }) }) as Backend;
    const t = await tryProgram(p, base, document, { pauseMs: 10 });
    expect(t).toEqual({ kind: 'ok' });
    expect(touched.filter(k => /^(fio|fs|setting|write|read)/.test(k))).toEqual([]);
  } finally { setPlatform(was, was !== 'windows' ? false : true); }
});

test('the progress dialog names the AI and thinking level, shows what the try does now, and logs the error and the fix', async () => {
  const { ide, backend, id } = setup();
  const seen: { info?: string; now?: string; log?: string; waiting?: string[] } = {};
  const trials = [{ ...errorTrial() }, { kind: 'ok' } as Trial];
  (trials[0] as Extract<Trial, { kind: 'error' }>).fix.itemId = id;
  const trial = vi.fn(async (_p: unknown, _b: unknown, _d: unknown, o?: { onStep?: (t: string) => void }) => {
    o?.onStep?.('Typing "abc" into 2 text boxes, then clicking Calculate');
    if (!seen.info) {
      seen.info = document.querySelector('.ai-try-info')?.textContent ?? '';
      seen.now = document.querySelector('.ai-try-now')?.textContent ?? '';
    } else seen.log = document.querySelector('.ai-try-log')?.textContent ?? '';
    return trials.shift()!;
  });
  backend.aiChat.mockImplementation(async () => {
    await new Promise(r => setTimeout(r, 0));   // the waiting dialog goes up once the request has started
    seen.waiting = [...document.querySelectorAll('.ai-wait-label')].map(e => e.textContent ?? '');
    return `\`\`\`vb\n${fixed}\n\`\`\``;
  });
  const events: string[] = [];
  const r = await runAndFix(ide, backend, await loadAiSettings(backend), document, { trial, onEvent: e => events.push(e) });
  expect(r).toEqual({ outcome: 'ok', fixed: 1 });
  expect(seen.info).toBe('AI: m  ·  Thinking: Medium  ·  up to 3 fixes');
  expect(seen.now).toBe('Now: Typing "abc" into 2 text boxes, then clicking Calculate');
  expect(seen.waiting).toContain('Fix 1 of 3: asking m about run-time error 11 in Form_Load...');
  expect(events).toEqual([
    'Run-time error 11 (Division by zero) in Form1.Form_Load, line 3',
    'Asking m for fix 1 of 3...',
    'Fix 1 applied to Form1.',
    'No run-time errors.',
  ]);
  // the second try's dialog shows the log so far, with times
  expect(seen.log).toMatch(/^0:0\d {2}Run-time error 11 \(Division by zero\) in Form1\.Form_Load, line 3\n0:0\d {2}Asking m for fix 1 of 3\.\.\.\n0:0\d {2}Fix 1 applied to Form1\.$/);
});

test('tryProgram tells what it does now', async () => {
  const p = newProject();
  const f = newForm('Form1', 'Private Sub cmdGo_Click()\nEnd Sub');
  const t = newControl(f, 'TextBox', { left: 0, top: 0 }, null);
  t.name = 'Text1';
  const b = newControl(f, 'CommandButton', { left: 0, top: 600 }, null);
  b.name = 'cmdGo';
  b.props.Caption = 'Go';
  f.controls.push(t, b);
  p.forms = [f];
  const steps: string[] = [];
  const r = await tryProgram(p, {} as Backend, document, { pauseMs: 0, onStep: s => steps.push(s) });
  expect(r.kind).toBe('ok');
  expect(steps.slice(0, 3)).toEqual(['Starting the program', 'Typing "12" into the text box', 'Typing "12" into the text box, then clicking Go']);
});

describe('AI > Test and Fix the Program', () => {
  const box = () => document.querySelector('.dlg98')?.textContent ?? '';
  const ok = () => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'OK')!.click();

  test('tries the open program, fixes its run-time error with the AI as one undo step and says so', async () => {
    const { p, ide, backend } = setup();
    const done = runTestAndFix(ide, backend, document);
    expect(ide.busy).toBe(true);
    await vi.waitFor(() => expect(box()).toContain('one run-time error fixed'), { timeout: 5000 });
    expect(document.querySelector('.dlg98 .title98, .dlg98')?.textContent).toContain('Test and Fix the Program');
    ok();
    await done;
    expect(p.forms[0].code).toBe(fixed);
    expect(backend.aiChat).toHaveBeenCalled();
    expect(ide.busy).toBe(false);
    ide.stack.undo();
    expect(p.forms[0].code).toBe(broken);
  });

  test('a program without errors is reported too, and the AI is not asked', async () => {
    const { p, ide, backend } = setup();
    p.forms[0].code = fixed;
    const done = runTestAndFix(ide, backend, document);
    await vi.waitFor(() => expect(box()).toContain('ran without run-time errors'), { timeout: 5000 });
    ok();
    await done;
    expect(backend.aiChat).not.toHaveBeenCalled();
  });

  test('does nothing while the IDE is busy or the program runs', async () => {
    const { ide, backend } = setup();
    ide.setBusy(true);
    await runTestAndFix(ide, backend, document);
    ide.setBusy(false);
    ide.setMode('run');
    await runTestAndFix(ide, backend, document);
    expect(backend.aiChat).not.toHaveBeenCalled();
    expect(document.querySelector('.dlg98')).toBeNull();
  });
});

test('a try does not cancel an IDE dialog that is open meanwhile (the form windows close without an Escape reaching it)', async () => {
  const { holdDialog } = await import('../../src/ai/askDialog');
  const p = newProject();
  const f = newForm('Form1', 'Private Sub cmdGo_Click()\nEnd Sub');
  const c = newControl(f, 'CommandButton', { left: 0, top: 0 }, null);
  c.name = 'cmdGo';
  f.controls.push(c);
  p.forms = [f];
  const hold = holdDialog(document, 'Trying the program...');
  expect((await tryProgram(p, {} as Backend, document, { pauseMs: 0 })).kind).toBe('ok');
  await new Promise(r => setTimeout(r, 10));
  expect(hold.cancelled()).toBe(false);
  hold.close();
});
