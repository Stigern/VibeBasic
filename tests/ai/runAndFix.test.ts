// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { type Trial, runAndFix, tryProgram } from '../../src/ai/runAndFix';
import { loadAiSettings } from '../../src/ai/settings';
import type { Backend } from '../../src/backend/backend';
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
