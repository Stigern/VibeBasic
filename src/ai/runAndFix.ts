// The AI Wizard's "Try the program and fix run-time errors": once the wizard's form is applied, the program runs headless
// (RunSession with an inline host in a hidden box), gets a number, nothing and nonsense in each TextBox and a click on each
// CommandButton but the ones that close it. A run-time error goes the Ask AI on errors way (buildFixRequest with the failing
// line's values) and its fix is applied without a preview; then the program is tried again. At most `rounds` fixes, and all
// of them together are one undo step. Files and SaveSetting go to a scratch MemoryFs, databases to SQLite in memory;
// network, serial ports, printing and the file dialogs are not used. MsgBox and InputBox are answered at once.
import type { Backend } from '../backend/backend';
import type { CodeWindow } from '../ide/codeWindow';
import type { IdeState } from '../ide/ideState';
import { compositeCmd, setCodeCmd } from '../model/commands';
import type { ControlDef, Project } from '../model/types';
import { messageBox98 } from '../ui98/dialogs';
import { type ErrorToFix, type Hold, exclusive, holdDialog, onAiAbort, runCodeConversation, settingsOrSetup } from './askDialog';
import { liveContextTokens } from './detect';
import { buildCodeRequest, buildFixRequest } from './context';
import { openTry, settle, type TryRun } from './tryRun';
export { sandboxBackend, sandboxPath } from './tryRun';
import { h } from '../ui98/dom';
import { THINKING_LABELS } from './optionsTab';
import { effortProfile } from './effortLevels';
import { contradiction, expectText, shows, stepsText, type PlanTest } from './wizardPlan';
import type { AiSettings } from './settings';
import type { ChatMessage } from './types';

/** How the program did when it was tried. `blocked`: it used something the trial leaves out (network, a database ...). */
export type Trial = { kind: 'ok' } | { kind: 'error'; fix: ErrorToFix; where: string } | { kind: 'blocked'; what: string } | { kind: 'cancel' };

export const RUN_AND_FIX_ROUNDS = 3;
/** What goes into every TextBox, one after the other (each followed by a click on every button). */
export const TRY_VALUES: readonly string[] = ['12', '', 'abc'];
/** Buttons a try never clicks (they close the program or throw work away). */
const CLOSING = /exit|close|quit|cancel|avslutt|lukk|avbryt|slett alt/i;

const caption = (c: ControlDef) => String(c.props.Caption ?? '').replace(/&/g, '');
export const ref = (c: ControlDef) => (c.index === null || c.index === undefined ? c.name : `${c.name}(${c.index})`);


/** Clicks a control the way the user would (its button or input in the hidden box), else fires its Click event. */
export async function clickControl(t: TryRun, formName: string, c: ControlDef): Promise<void> {
  const el = t.box.querySelector<HTMLElement>(`[data-control-id="${c.id}"]`);
  const target = el?.querySelector<HTMLElement>('button, input') ?? el;
  if (target) target.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
  else await t.session.fire(formName, `${ref(c).replace(/\(.*$/, '')}_Click`, []).catch(() => {});
}

/** Runs `project` once in a hidden box and pokes its startup form (see the top of this file). */
/** `onStep`: told what the try does now ("Clicking Calculate"), for the progress dialog. */
export async function tryProgram(project: Project, base: Backend, doc: Document,
  o: { signal?: AbortSignal; values?: readonly string[]; pauseMs?: number; onStep?: (text: string) => void } = {}): Promise<Trial> {
  const pause = o.pauseMs ?? 60;
  if (o.signal?.aborted) return { kind: 'cancel' };
  const t = openTry(project, base, doc, { signal: o.signal });
  const { session } = t;
  const result = (where: string): Trial | null => {
    if (o.signal?.aborted) return { kind: 'cancel' };
    const what = t.blocked(), found = t.found();
    if (found) return what ? { kind: 'blocked', what } : { kind: 'error', fix: found, where };
    return null;
  };
  const step = (text: string) => { try { o.onStep?.(text); } catch { /* the dialog is gone */ } };
  try {
    step('Starting the program');
    try { await session.start(); } catch { /* the error, if any, came through onBreak */ }
    await settle(pause);
    const started = result('when the program started');
    if (started) return started;
    const form = t.form;
    if (!form) return { kind: 'ok' };
    const boxes = form.controls.filter(c => c.type === 'TextBox');
    const buttons = form.controls.filter(c => c.type === 'CommandButton' && !CLOSING.test(`${caption(c)} ${c.name}`));
    for (const v of o.values ?? TRY_VALUES) {
      const typed = `with ${JSON.stringify(v)} typed into ${boxes.length ? 'every text box' : 'nothing'}`;
      const typing = boxes.length ? `Typing ${JSON.stringify(v)} into ${boxes.length === 1 ? 'the text box' : `${boxes.length} text boxes`}` : '';
      if (typing) step(typing);
      for (const b of boxes) {
        if (t.ended()) return result(typed) ?? { kind: 'ok' };
        try { await session.immediate(`${form.name}.${ref(b)}.Text = "${v}"`); } catch { /* the form is gone */ }
        await settle(0);
        const r = result(`${typed}`);
        if (r) return r;
      }
      for (const b of buttons) {
        if (t.ended()) return result(typed) ?? { kind: 'ok' };
        step(`${typing ? `${typing}, then c` : 'C'}licking ${caption(b) || b.name}`);
        await clickControl(t, form.name, b);
        await settle(pause);
        const r = result(`${typed}, then clicking ${caption(b) || b.name}`);
        if (r) return r;
      }
    }
    return result('') ?? { kind: 'ok' };
  } finally { t.dispose(); }
}

/** How the plan's test cases went: all passed (some may have been left out), one failed, or one stopped on an error. */
export type TestRun =
  | { kind: 'pass'; passed: number; skipped: string[] }
  | { kind: 'fail'; test: PlanTest; got: string; passed: number; skipped: string[] }
  | { kind: 'error'; test: PlanTest; fix: ErrorToFix; where: string }
  | { kind: 'blocked'; what: string } | { kind: 'cancel' };

export const vbString = (s: string) => `"${s.replace(/"/g, '""')}"`;
/** The control a test names ("txtBill", "optSize(1)") on `form`, or undefined. */
export function controlNamed(form: Project['forms'][number], name: string): ControlDef | undefined {
  const m = /^(\w+)(?:\((\d+)\))?$/.exec(name.trim());
  if (!m) return undefined;
  const same = form.controls.filter(c => c.name.toLowerCase() === m[1].toLowerCase());
  return m[2] !== undefined ? same.find(c => c.index === Number(m[2])) : same.find(c => c.index === null || c.index === undefined) ?? same[0];
}
/** Match what the control displays and keep only a short preview for failed checks. */
async function checkShown(t: TryRun, formName: string, c: ControlDef, expected: string, exact?: boolean): Promise<{ matches: boolean; preview: string }> {
  if (c.type === 'ListBox') {
    const list = t.box.querySelector<HTMLSelectElement>(`[data-control-id="${c.id}"] select.vb-listbox`);
    let preview = '';
    for (const item of list?.options ?? []) {
      const text = item.textContent ?? '';
      if (shows(text, expected, exact)) return { matches: true, preview: '' };
      if (preview.length < 200) preview = (preview + (preview ? '\n' : '') + text).slice(0, 200);
    }
    return { matches: false, preview };
  }
  const at = `${formName}.${ref(c)}`;
  const prop = /^(TextBox|ComboBox|RichTextBox|MaskEdBox)$/.test(c.type) ? 'Text' : /^(Label|Frame|CommandButton|CheckBox|OptionButton)$/.test(c.type) ? 'Caption' : '';
  const text = (await t.session.immediate(`? ${prop ? `${at}.${prop}` : at}`)).replace(/\r?\n$/, '');
  return { matches: shows(text, expected, exact), preview: text.slice(0, 200) };
}

/** Runs each test case in a fresh hidden run of `project`; stops at the first that fails or stops on an error. */
export async function runPlanTests(project: Project, base: Backend, doc: Document, tests: readonly PlanTest[],
  o: { signal?: AbortSignal; pauseMs?: number; onStep?: (text: string) => void } = {}): Promise<TestRun> {
  const pause = o.pauseMs ?? 60;
  const skipped: string[] = [];
  let passed = 0;
  const step = (text: string) => { try { o.onStep?.(text); } catch { /* the dialog is gone */ } };
  for (const [i, test] of tests.entries()) {
    if (o.signal?.aborted) return { kind: 'cancel' };
    step(`Test ${i + 1} of ${tests.length}: ${test.name}`);
    const t = openTry(project, base, doc, { signal: o.signal });
    try {
      const stopped = (where: string): TestRun | null => {
        if (o.signal?.aborted) return { kind: 'cancel' };
        const what = t.blocked(), found = t.found();
        if (found) return what ? { kind: 'blocked', what } : { kind: 'error', test, fix: found, where: `in the test "${test.name}" (${where})` };
        return null;
      };
      try { await t.session.start(); } catch { /* the error, if any, came through onBreak */ }
      await settle(pause);
      const early = stopped('when the program started');
      if (early) return early;
      const form = t.form;
      if (!form) return { kind: 'pass', passed, skipped: [...skipped, ...tests.slice(i).map(x => x.name)] };
      const names = [...test.steps.map(s => ('click' in s ? s.click : s.set)), ...test.expect.flatMap(e => ('control' in e ? [e.control] : []))];
      const missing = names.find(n => !controlNamed(form, n));
      if (missing) { skipped.push(`${test.name} (no control ${missing})`); continue; }
      let gone = false;
      for (const s of test.steps) {
        if (t.ended()) { gone = true; break; }
        const c = controlNamed(form, 'click' in s ? s.click : s.set)!;
        if ('click' in s) await clickControl(t, form.name, c);
        else {
          const at = `${form.name}.${ref(c)}`;
          const statement = c.type === 'CheckBox' ? `${at}.Value = ${/^(1|true|yes|on|checked)$/i.test(s.value.trim()) ? 1 : 0}`
            : c.type === 'OptionButton' ? `${at}.Value = True` : `${at}.Text = ${vbString(s.value)}`;
          try { await t.session.immediate(statement); } catch { /* the form is gone */ }
        }
        await settle(pause);
        const r = stopped(stepsText({ ...test, steps: test.steps.slice(0, test.steps.indexOf(s) + 1) }));
        if (r) return r;
      }
      const misses: string[] = [];
      for (const e of test.expect) {
        if ('msgbox' in e) {
          const want = e.msgbox.trim().toLowerCase();
          if (!t.messages.some(m => m.toLowerCase().includes(want)))
            misses.push(t.messages.length ? `the MsgBox said ${JSON.stringify(t.messages.join(' / ').slice(0, 200))}` : 'no MsgBox came up');
          continue;
        }
        const c = controlNamed(form, e.control)!;
        if (gone || t.ended()) { misses.push('the program ended before it could be checked'); break; }
        let check = { matches: false, preview: '' };
        try { check = await checkShown(t, form.name, c, e.shows, e.exact); } catch { /* the control is gone */ }
        if (!check.matches) misses.push(`${e.control} shows ${JSON.stringify(check.preview)}`);
      }
      const late = stopped('while its result was read');
      if (late) return late;
      if (misses.length) return { kind: 'fail', test, got: misses.join('; '), passed, skipped };
      passed++;
    } finally { t.dispose(); }
  }
  return { kind: 'pass', passed, skipped };
}

export interface RunAndFixResult {
  outcome: 'ok' | 'still failing' | 'blocked' | 'cancel' | 'gave up';
  /** Fixes applied (one undo step). */
  fixed: number;
  /** The error still there, the AI's error or what was blocked. */
  detail?: string;
  /** The plan's test cases, when there were any: how many there were, passed at the end, were left out (no such control), or the AI said were wrong. */
  tests?: { total: number; passed: number; skipped: number; wrong: number };
}

/** A code window over an item's code (no editor): what the fix conversation reads and changes. */
function codeOf(item: { code: string }, line: number): CodeWindow {
  return {
    getSource: () => item.code, getCursorLine: () => line, getSelection: () => null,
    applyChange: (from: number, to: number, text: string) => { item.code = item.code.slice(0, from) + text + item.code.slice(to); },
  } as unknown as CodeWindow;
}

const describe = (t: Extract<Trial, { kind: 'error' }>) =>
  `${t.fix.error.compile ? 'Compile error' : `Run-time error ${t.fix.error.number}`}: ${t.fix.error.description} (${t.where})`;

/** "Run-time error 11 (Division by zero) in cmdCalc_Click, line 4": the error and where it is, for the progress log. */
const errorAt = (t: Extract<Trial, { kind: 'error' }>, item: string) => {
  const e = t.fix.error;
  return `${e.compile ? 'Compile error' : `Run-time error ${e.number}`} (${e.description}) in ${item}${e.procName ? `.${e.procName}` : ''}, line ${e.line}`;
};

export const clock = (ms: number) => { const sec = Math.floor(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

/** What the progress dialog shows: the AI and thinking level, what the try does now, a timed log and the time so far. */
export interface Progress extends Hold { step(text: string): void }
export function progressDialog(doc: Document, title: string, info: string, log: readonly string[], t0: number): Progress {
  const now = h('div', { class: 'ai-try-now', style: 'margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, 'Now: getting ready');
  const box = h('div', {
    class: 'ai-try-log', 'aria-live': 'polite',
    style: 'box-sizing:border-box;height:110px;margin-top:6px;padding:2px 4px;overflow-y:auto;background:#fff;color:#000;'
      + 'font:12px/14px "Courier New",monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;'
      + 'box-shadow:inset -1px -1px #fff,inset 1px 1px #808080,inset -2px -2px #dfdfdf,inset 2px 2px #000',
  }, log.join('\n'));
  const elapsed = h('div', { class: 'ai-try-elapsed', style: 'margin-top:6px' }, `Time so far: ${clock(Date.now() - t0)}`);
  const hold = holdDialog(doc, title, [h('div', { class: 'ai-try-info', style: 'margin-top:6px' }, info), now, box, elapsed]);
  box.scrollTop = box.scrollHeight;
  const timer = setInterval(() => { elapsed.textContent = `Time so far: ${clock(Date.now() - t0)}`; }, 1000);
  void hold.result.finally(() => clearInterval(timer));
  return { ...hold, step: text => { now.textContent = `Now: ${text}`; }, close: () => { clearInterval(timer); hold.close(); } };
}

/** The answer that says a test case expects the wrong thing (the fix request for a failed test offers it). */
export const TEST_IS_WRONG = 'TEST IS WRONG';

/** The fix request for a failed test case: what was done, what was expected and what showed, and the original request. */
export function testFixPrompt(test: PlanTest, got: string, request?: string): string {
  return [
    'The program was tested from a fresh start, and one test case failed.',
    `Test: ${test.name}`,
    `Steps: ${stepsText(test)}`,
    `Expected (checked once, after the last step): ${expectText(test)}`,
    `What happened: ${got}`,
    ...(request ? ['', `What the program should do (the original request):\n${request}`] : []),
    '',
    'Fix the code so that this test passes, without breaking anything else.',
    `If the program already does what the request asks and the test expects the wrong thing, change nothing and answer with only: ${TEST_IS_WRONG}`,
  ].join('\n');
}

/**
 * The loop: try, fix, try again; at most `rounds` fixes. With `tests` (the AI Wizard's plan), a program that runs without
 * errors is then checked with its test cases, and a failed one goes to the AI as well. A progress dialog with Cancel shows
 * the AI it uses, what the try does now and a timed log of what happened; the AI's own waiting dialog names the error it
 * fixes. `onEvent` gets each log line.
 */
export async function runAndFix(ide: IdeState, backend: Backend, settings: AiSettings, doc: Document,
  o: { rounds?: number; signal?: AbortSignal; deadlineReached?: () => boolean; trial?: typeof tryProgram; tests?: readonly PlanTest[]; request?: string; runTests?: typeof runPlanTests;
    onEvent?: (text: string) => void;
    /** Told each test case that was left out because it cannot pass or the AI found it wrong. */ onDropped?: (test: PlanTest) => void } = {}): Promise<RunAndFixResult> {
  const rounds = o.rounds ?? (settings.effort ? effortProfile(settings.effort).runFixRounds : RUN_AND_FIX_ROUNDS);
  const trial = o.trial ?? tryProgram;
  const testRun = o.runTests ?? runPlanTests;
  let tests = [...(o.tests ?? [])];
  const total = tests.length;
  let wrong = 0;
  const project = ide.project;
  const before = new Map<string, string>();   // itemId -> its code before the first fix
  const itemOf = (id: string) => project.forms.find(f => f.id === id) ?? project.modules.find(m => m.id === id);
  const t0 = Date.now();
  const log: string[] = [];
  const note = (text: string) => { log.push(`${clock(Date.now() - t0)}  ${text}`); o.onEvent?.(text); };
  const info = `AI: ${settings.model || '(no model)'}  \u00b7  Thinking: ${THINKING_LABELS[settings.thinking] ?? settings.thinking}  \u00b7  up to ${rounds} fixes`
    + (total ? `  \u00b7  ${total} test cases` : '');
  const testStats = (passed: number, skipped: number) => (total ? { tests: { total, passed, skipped, wrong } } : {});
  let fixed = 0;
  let stop: AbortController | undefined;
  const detach = onAiAbort(o.signal, () => stop?.abort());
  try {
    for (let round = 0; ; round++) {
      if (o.deadlineReached?.() || o.signal?.aborted) return { outcome: 'cancel', fixed };
      const title = round === 0 ? 'Trying the program...' : `Trying the program again (after fix ${round} of ${rounds})...`;
      const hold = progressDialog(doc, title, info, log, t0);
      const trialStop = stop = new AbortController();
      void hold.result.then(r => { if (r === 'cancel') trialStop.abort(); });
      let t: Trial;
      try { t = await trial(project, backend, doc, { signal: trialStop.signal, onStep: hold.step }); }
      catch (e) { hold.close(); return { outcome: 'gave up', fixed, detail: e instanceof Error ? e.message : String(e) }; }
      if (o.deadlineReached?.() || trialStop.signal.aborted || hold.cancelled() || t.kind === 'cancel' || ide.project !== project) { hold.close(); return { outcome: 'cancel', fixed }; }
      if (t.kind === 'blocked') { note(`Stopped: ${t.what} is not used while trying.`); hold.close(); return { outcome: 'blocked', fixed, detail: t.what }; }
      /** A failed test case to fix (when the try itself found no error). */
      let failed: Extract<TestRun, { kind: 'fail' }> | null = null;
      if (t.kind === 'ok') {
        note('No run-time errors.');
        if (!tests.length) { hold.close(); return { outcome: 'ok', fixed, ...testStats(0, 0) }; }
        let r: TestRun;
        try { r = await testRun(project, backend, doc, tests, { signal: trialStop.signal, onStep: hold.step }); }
        catch (e) { hold.close(); return { outcome: 'gave up', fixed, detail: e instanceof Error ? e.message : String(e) }; }
        if (trialStop.signal.aborted || hold.cancelled() || r.kind === 'cancel' || ide.project !== project) { hold.close(); return { outcome: 'cancel', fixed }; }
        if (r.kind === 'blocked') { note(`Stopped: ${r.what} is not used while testing.`); hold.close(); return { outcome: 'blocked', fixed, detail: r.what }; }
        if (r.kind === 'pass') {
          for (const s of r.skipped) note(`Test left out: ${s}.`);
          note(`${r.passed} of ${tests.length} test cases passed.`);
          hold.close();
          return { outcome: 'ok', fixed, ...testStats(r.passed, r.skipped.length) };
        }
        if (r.kind === 'error') t = { kind: 'error', fix: r.fix, where: r.where };
        else { failed = r; note(`Test "${r.test.name}" failed: expected ${expectText(r.test)}; ${r.got}.`); }
      }
      const form = project.forms.find(f => f.name.toLowerCase() === project.startupForm.toLowerCase()) ?? project.forms[0];
      const impossible = failed ? contradiction(failed.test, name => !!form && controlNamed(form, name)?.type === 'ListBox') : null;
      if (failed && impossible) {
        // a test no program can pass: left out without asking the AI
        const test = failed.test;
        tests = tests.filter(x => x !== test && x.name !== test.name);
        wrong++;
        o.onDropped?.(test);
        note(`The test "${test.name}" cannot pass (${impossible.replace(/; make two tests$/, '')}); it is left out.`);
        hold.close();
        continue;
      }
      if (round >= rounds) {
        note(`Gave up after ${rounds} fixes.`); hold.close();
        if (failed) return { outcome: 'still failing', fixed, detail: `The test "${failed.test.name}" fails: ${stepsText(failed.test)}; expected ${expectText(failed.test)}, but ${failed.got}.`, ...testStats(failed.passed, failed.skipped.length) };
        return { outcome: 'still failing', fixed, detail: t.kind === 'error' ? describe(t) : '' };
      }
      let first: ChatMessage[] | null, item: ReturnType<typeof itemOf>, line: number, waitLabel: string;
      if (failed) {
        const test = failed.test;
        item = form;
        const clicked = [...test.steps].reverse().find(s => 'click' in s);
        const proc = clicked && 'click' in clicked ? new RegExp(`^\\s*(?:Private |Public )?Sub\\s+${clicked.click.replace(/\(.*$/, '')}_Click\\b`, 'im') : null;
        const at = proc && form ? form.code.split(/\r\n|\n|\r/).findIndex(l => proc.test(l)) : -1;
        line = at + 1 || 1;
        first = (() => { try { return form ? buildCodeRequest(project, form.id, line, testFixPrompt(test, failed!.got, o.request), { contextTokens: settings.contextTokens }) : null; } catch { return null; } })();
        waitLabel = `Fix ${round + 1} of ${rounds}: asking ${settings.model || 'the AI'} about the failed test "${test.name}"...`;
      } else {
        const err = t as Extract<Trial, { kind: 'error' }>;
        item = itemOf(err.fix.itemId);
        note(errorAt(err, item?.name ?? '?'));
        line = err.fix.error.line;
        first = !item ? null : (() => {
          try { return buildFixRequest(project, item.id, err.fix.error, err.fix.vars, { contextTokens: settings.contextTokens, lineValues: err.fix.lineValues }); } catch { return null; }
        })();
        if (first) first[first.length - 1].content += `\n\nThe error happened when the program was tried ${err.where}.`;
        const errName = err.fix.error.compile ? 'the compile error' : `run-time error ${err.fix.error.number}`;
        waitLabel = `Fix ${round + 1} of ${rounds}: asking ${settings.model || 'the AI'} about ${errName}${err.fix.error.procName ? ` in ${err.fix.error.procName}` : ''}...`;
      }
      const detail = failed ? `The test "${failed.test.name}" fails: ${failed.got}.` : describe(t as Extract<Trial, { kind: 'error' }>);
      if (!item || !first) { hold.close(); return { outcome: 'gave up', fixed, detail }; }
      if (!before.has(item.id)) before.set(item.id, item.code);
      note(`Asking ${settings.model || 'the AI'} for fix ${round + 1} of ${rounds}...`);
      hold.step(`waiting for ${settings.model || 'the AI'}`);
      const auto: NonNullable<Parameters<typeof runCodeConversation>[1]['auto']> = {};
      try { await runCodeConversation({ ide, backend, settings, doc, hold, signal: o.signal, deadlineReached: o.deadlineReached }, { first, itemId: item.id, codeWin: codeOf(item, line), mode: 'fix', auto, waitLabel }); }
      finally { hold.close(); }
      if (auto.outcome === 'cancel') return { outcome: 'cancel', fixed };
      if (failed && auto.outcome !== 'applied' && auto.reply && new RegExp(TEST_IS_WRONG, 'i').test(auto.reply)) {
        // the AI says the test expects the wrong thing: it is left out, and the program is tried again
        const test = failed.test;
        tests = tests.filter(x => x !== test && x.name !== test.name);
        wrong++;
        o.onDropped?.(test);
        note(`The AI says the test "${test.name}" expects the wrong thing; it is left out.`);
        continue;
      }
      if (auto.outcome !== 'applied') { note(`The AI could not fix it${auto.message ? `: ${auto.message}` : '.'}`); return { outcome: 'gave up', fixed, detail: auto.message ?? detail }; }
      fixed++;
      note(`Fix ${fixed} applied to ${item.name}.`);
    }
  } finally {
    detach();
    // one undo step: the code goes back to where it was, then the fixes are applied as one command
    const cmds = [...before].flatMap(([id, old]) => {
      const it = itemOf(id);
      if (!it || it.code === old) return [];
      const now = it.code;
      it.code = old;
      return [setCodeCmd(id, now)];
    });
    if (cmds.length && ide.project === project) ide.stack.execute(compositeCmd('AI run and fix', cmds));
  }
}

/**
 * runAndFix, then a word to the user when there is something to say. `o.title`: the message box title; `o.always`: also
 * report a program that ran without errors and one that was stopped at something the try leaves out (the Tools command,
 * where the user asked for the try; the AI Wizard only speaks up about fixes and errors).
 */
export async function runAndFixAndReport(ide: IdeState, backend: Backend, settings: AiSettings, doc: Document,
  o: { title?: string; always?: boolean; tests?: readonly PlanTest[]; request?: string; onDropped?: (test: PlanTest) => void;
    /** No message box: what it would say goes into the result's `report` (the AI Wizard says it all at the end). */ quiet?: boolean } = {}): Promise<RunAndFixResult & { report?: string }> {
  const events: string[] = [];
  const r = await runAndFix(ide, backend, settings, doc, { onEvent: e => events.push(e), tests: o.tests, request: o.request, onDropped: o.onDropped });
  const steps = events.length ? `\n\nWhat happened:\n${events.map(e => `- ${e}`).join('\n')}` : '';
  const fixes = r.fixed === 1 ? 'one run-time error' : `${r.fixed} run-time errors`;
  const undo = r.fixed ? ' (Edit > Undo takes the fixes back)' : '';
  let report: string | undefined;
  const say = async (prompt: string, buttons: number) => { if (o.quiet) report = prompt; else await messageBox98(doc, { prompt, title: o.title ?? 'AI Wizard', buttons }); };
  const t = r.tests;
  if (t && r.outcome === 'ok') {
    // the plan's test cases ran: always say how they went
    const left = [t.skipped ? `${t.skipped} left out because the form has no such control` : '',
      t.wrong ? `${t.wrong} left out because the AI found ${t.wrong === 1 ? 'it' : 'them'} wrong` : ''].filter(Boolean).join(', ');
    await say(`The program was tried and tested: ${t.passed} of ${t.total} test cases from the plan passed${left ? ` (${left})` : ''}${r.fixed ? `, after ${r.fixed === 1 ? 'one fix' : `${r.fixed} fixes`}${undo}` : ''}.${steps}`, 64);
    return { ...r, report };
  }
  if (r.outcome === 'ok' && r.fixed) await say(`The program was tried and ${fixes} fixed${undo}.${steps}`, 64);
  else if (r.outcome === 'ok' && o.always) await say(`The program was tried and ran without run-time errors. Every text box got a number, nothing and text, and every button was clicked except the ones that close the program.${steps}`, 64);
  else if (r.outcome === 'blocked' && (o.always || o.quiet)) await say(`The program was tried${r.fixed ? ` and ${fixes} fixed${undo}` : ''}, but it uses ${r.detail}, which is left out while trying, so the try stopped there.${steps}`, 48);
  else if (r.outcome === 'still failing') await say(`The program was tried and ${r.fixed ? `${fixes} fixed${undo}, but it` : 'it'} still stops:\n\n${r.detail}\n\nRun it (F5) and use Ask AI on the error.${steps}`, 48);
  else if (r.outcome === 'gave up') await say(`The program was tried and stopped with an error the AI could not fix${r.fixed ? ` (${fixes} fixed${undo})` : ''}:\n\n${r.detail ?? ''}${steps}`, 48);
  return { ...r, report };
}

/**
 * AI > Test and Fix the Program: the AI Wizard's try-and-fix on the open project, at any time. The program runs out of
 * sight in the sandbox (tryProgram), and run-time errors go to the AI, at most RUN_AND_FIX_ROUNDS fixes, one undo step.
 * The prompt budget follows the model's limit as the server reports it now.
 */
export function runTestAndFix(ide: IdeState, backend: Backend, doc: Document = document): Promise<void> {
  if (ide.mode !== 'design') return Promise.resolve();
  return exclusive(ide, async () => {
    if (!ide.project.forms.length) { await messageBox98(doc, { prompt: 'The project has no form to try.', title: 'Test and Fix the Program', buttons: 48 }); return; }
    const stored = await settingsOrSetup(ide, backend, doc);
    if (!stored) return;
    const contextTokens = await liveContextTokens(backend, stored);
    await runAndFixAndReport(ide, backend, { ...stored, ...(contextTokens ? { contextTokens } : {}) }, doc, { title: 'Test and Fix the Program', always: true });
  });
}
