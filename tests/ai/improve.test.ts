// @vitest-environment jsdom
// AI > Improve the Program: the plan and its reviews, the suite of test cases that grows, forks with the best kept, the game
// check, snapshots, the time limit, and rounds undone when what fails stays.
import { afterEach, expect, test, vi } from 'vitest';
import { holdDialog } from '../../src/ai/askDialog';
import {
  FULL_HISTORY, REVIEW_EVERY, STUCK_AFTER, gameProblem, historyText, improveDialog, improveLoop, improvePrompt, improveSummary,
  parseImprovePlan, rank, reportHtml, runFolder, runImprove, type Candidate, type ImproveChoices, type ImproveSteps, type PlanItem, type RoundNote,
} from '../../src/ai/improve';
import type { RunAndFixResult } from '../../src/ai/runAndFix';
import { defaultAiSettings } from '../../src/ai/settings';
import type { PlanTest } from '../../src/ai/wizardPlan';
import { BrowserBackend } from '../../src/backend/browserBackend';
import { IdeState } from '../../src/ide/ideState';
import { setCodeCmd } from '../../src/model/commands';
import { newProject } from '../../src/model/controls';
import { parseProject } from '../../src/model/serialize';

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

const T = (name: string): PlanTest => ({ name, steps: [{ click: 'cmdGo' }], expect: [{ control: 'lblOut', shows: name }] });

function setup(o: Partial<ImproveChoices> = {}) {
  const ide = new IdeState(newProject());
  const form = ide.project.forms[0];
  form.code = "' start";
  const c: ImproveChoices = { goal: 'More fun', rounds: 3, formId: form.id, tryAfter: true, effort: 'normal', plan: false, forks: 1, minutes: 0, snapshots: false, ...o };
  return { ide, form, c };
}

/** Steps where each attempt appends a line to the code; the try answers from `checks` in order. Records what was asked. */
function fake(ide: IdeState, formId: string, o: { checks?: RunAndFixResult['outcome'][]; plans?: (PlanItem[] | null)[]; evals?: { ok: boolean; passed: number }[];
  judge?: number; games?: (string | null)[]; clock?: { t: number } } = {}) {
  const asked: string[] = [], planned: { prompt: string; review: boolean }[] = [], checked: (readonly PlanTest[])[] = [], snaps: number[] = [];
  let n = 0;
  const steps: ImproveSteps = {
    plan: async (prompt, review) => { planned.push({ prompt, review }); return o.plans?.shift() ?? null; },
    propose: async prompt => { asked.push(prompt); n++; return { what: `idea ${n}`, problems: 0, data: n }; },
    evaluate: async () => o.evals?.shift() ?? { ok: true, passed: 0 },
    judge: async () => o.judge ?? 0,
    apply: (cand: Candidate) => {
      const f = ide.project.forms.find(x => x.id === formId)!;
      ide.stack.execute(setCodeCmd(formId, `${f.code}\n' ${cand.what}`));
    },
    check: async tests => { checked.push(tests); return { outcome: o.checks?.shift() ?? 'ok', fixed: 0, detail: 'Run-time error 9: Subscript out of range' }; },
    game: async () => o.games?.shift() ?? null,
    snapshot: async round => { snaps.push(round); },
    now: () => (o.clock ? (o.clock.t += 60_000) : 0),
  };
  return { steps, asked, planned, checked, snaps };
}

test('kept rounds stay as their own undo steps; a round whose errors stay is undone and the next one hears why', async () => {
  const { ide, form, c } = setup();
  const f = fake(ide, form.id, { checks: ['ok', 'still failing', 'ok'] });
  const r = await improveLoop(ide, c, f.steps);
  expect(r.ended).toBe('done');
  expect(r.notes.map(n => n.outcome)).toEqual(['kept', 'undone', 'kept']);
  expect(form.code).toBe("' start\n' idea 1\n' idea 3");
  expect(ide.stack.depth).toBe(2);
  expect(f.asked[2]).toContain('Round 1 (kept): idea 1');
  expect(f.asked[2]).toMatch(/Round 2 \(undone: Run-time error 9.*\): idea 2/);
  expect(f.snaps).toEqual([0, 1, 3]);
});

test('the run stops after STUCK_AFTER rounds in a row that came to nothing', async () => {
  const { ide, form, c } = setup({ rounds: 10 });
  const r = await improveLoop(ide, c, fake(ide, form.id, { checks: Array(10).fill('gave up') }).steps);
  expect(r.ended).toBe('stuck');
  expect(r.notes).toHaveLength(STUCK_AFTER);
  expect(form.code).toBe("' start");
  expect(improveSummary(r, c)).toContain(`${STUCK_AFTER} rounds in a row`);
});

test('Cancel ends the run and keeps the rounds before it; a cancelled try undoes its round', async () => {
  const { ide, form, c } = setup({ rounds: 5 });
  const f = fake(ide, form.id, { checks: ['ok', 'cancel'] });
  const r = await improveLoop(ide, c, f.steps);
  expect(r.ended).toBe('cancel');
  expect(r.notes.map(n => n.outcome)).toEqual(['kept', 'undone']);
  expect(form.code).toBe("' start\n' idea 1");
  const g = setup({ rounds: 5 });
  const f2 = fake(g.ide, g.form.id);
  let calls = 0;
  const propose = f2.steps.propose;
  f2.steps.propose = async (p, r2, a) => (++calls === 2 ? 'cancel' : propose(p, r2, a));
  expect((await improveLoop(g.ide, g.c, f2.steps)).kept).toBe(1);
});

test('a plan gives each round its step and test; kept tests join the suite, and every later round must pass them', async () => {
  const { ide, form, c } = setup({ rounds: 3, plan: true });
  const plan = [{ title: 'Add a score', test: T('score') }, { title: 'Dark look' }, { title: 'Restart button', test: T('restart') }];
  const f = fake(ide, form.id, { plans: [plan], checks: ['ok', 'ok', 'ok'] });
  const r = await improveLoop(ide, c, f.steps);
  expect(f.planned).toHaveLength(1);
  expect(f.asked[0]).toContain("This round's step of the plan: Add a score");
  expect(f.asked[0]).toContain('score: click cmdGo; then lblOut shows "score"');
  expect(f.checked.map(t => t.map(x => x.name))).toEqual([['score'], ['score'], ['score', 'restart']]);
  expect(f.asked[2]).toContain('These tests of earlier rounds must still pass:');
  expect(r.suite).toBe(2);
  expect(r.notes[1].item).toBe('Dark look');
});

test('the plan is reviewed every REVIEW_EVERY kept rounds and when it runs out', async () => {
  const { ide, form, c } = setup({ rounds: REVIEW_EVERY + 2, plan: true });
  const many = Array.from({ length: 6 }, (_, i) => ({ title: `step ${i + 1}` }));
  const f = fake(ide, form.id, { plans: [many, [{ title: 'reviewed step' }], [{ title: 'last' }]] });
  await improveLoop(ide, c, f.steps);
  expect(f.planned.map(p => p.review)).toEqual([false, true, true]);
  expect(f.planned[1].prompt).toContain('Steps still in the old plan');
  expect(f.asked[REVIEW_EVERY]).toContain('reviewed step');
});

test('forks: every attempt is tried on a copy and the best that passes is applied; the judge picks between equals', async () => {
  const a = setup({ rounds: 1, forks: 3 });
  const f = fake(a.ide, a.form.id, { evals: [{ ok: false, passed: 0 }, { ok: true, passed: 1 }, { ok: true, passed: 0 }] });
  const r = await improveLoop(a.ide, a.c, f.steps);
  expect(f.asked[1]).toContain('attempt 2 of 3');
  expect(f.asked[2]).toContain('- idea 1\n- idea 2');
  expect(a.form.code).toBe("' start\n' idea 2");
  expect(r.notes[0].what).toContain('attempt 2 of 3');
  const b = setup({ rounds: 1, forks: 2 });
  const g = fake(b.ide, b.form.id, { evals: [{ ok: true, passed: 0 }, { ok: true, passed: 0 }], judge: 1 });
  await improveLoop(b.ide, b.c, g.steps);
  expect(b.form.code).toBe("' start\n' idea 2");
});

const proposalReply = (caption: string) => JSON.stringify({ ops: [{ op: 'form', props: { Caption: caption } }] });

function setupJudging(o: Partial<ImproveChoices> = {}) {
  const { ide, form, c } = setup({ rounds: 1, forks: 2, effort: 'quick', tryAfter: false, ...o });
  const backend = new BrowserBackend();
  const settings = { ...defaultAiSettings(), model: 'fake-model', vision: false as const, formPicture: 'off' as const };
  const chat = vi.spyOn(backend, 'aiChat')
    .mockResolvedValueOnce(proposalReply('First attempt'))
    .mockResolvedValueOnce(proposalReply('Second attempt'));
  return { ide, form, backend, chat, run: () => runImprove(ide, backend, settings, document, c, { quiet: true }) };
}

test('Cancel during judging keeps the earlier round without applying or saving the current round', async () => {
  vi.useFakeTimers();
  const { ide, form, backend, chat, run } = setupJudging({ rounds: 2, snapshots: true });
  ide.filePath = '/judging/Judging.vbb';
  chat.mockResolvedValueOnce('BEST: 2')
    .mockResolvedValueOnce(proposalReply('Current first'))
    .mockResolvedValueOnce(proposalReply('Current second'))
    .mockImplementationOnce(() => new Promise(() => {}));
  const result = run();
  try {
    await vi.advanceTimersByTimeAsync(2_000);
    expect(chat).toHaveBeenCalledTimes(6);
    const judgeDialog = [...document.querySelectorAll('.dlg98')].find(el => el.textContent?.includes('Comparing 2 attempts'))!;
    const cancel = [...judgeDialog.querySelectorAll('button')].find(el => el.textContent === 'Cancel')!;
    cancel.click();

    expect(await result).toMatchObject({ ended: 'cancel', kept: 1, notes: [{ round: 1, outcome: 'kept' }] });
    expect(chat.mock.calls[5][5]?.signal?.aborted).toBe(true);
    expect(form.props.Caption).toBe('Second attempt');
    expect(ide.stack.depth).toBe(1);
    const { dirs: [dir] } = await backend.listDir('/judging/Improve');
    const path = `/judging/Improve/${dir}`;
    expect((await backend.listDir(path)).files.map(file => file.name)).toEqual(['log.txt', 'report.html', 'round-00.vbb', 'round-01.vbb']);
    expect(parseProject(await backend.readTextFile(`${path}/round-01.vbb`)).forms[0].props.Caption).toBe('Second attempt');
  } finally {
    [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'Cancel')?.click();
    await vi.advanceTimersByTimeAsync(2_000);
    localStorage.clear();
  }
});

test.each(['resolves', 'rejects'])('Cancel stops the round when the judge request %s as the button is pressed', async outcome => {
  vi.useFakeTimers();
  const { ide, chat, run } = setupJudging();
  let finish!: () => void;
  chat.mockImplementationOnce(() => new Promise((resolve, reject) => {
    finish = outcome === 'resolves' ? () => resolve('BEST: 2') : () => reject(new Error('Provider unavailable'));
  }));
  const result = run();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(chat).toHaveBeenCalledTimes(3);
  const judgeDialog = [...document.querySelectorAll('.dlg98')].find(el => el.textContent?.includes('Comparing 2 attempts'))!;
  const cancel = [...judgeDialog.querySelectorAll('button')].find(el => el.textContent === 'Cancel')!;
  let pressedWhileOpen = false;
  finish();
  queueMicrotask(() => {
    pressedWhileOpen = cancel.isConnected;
    cancel.click();
  });

  expect(await result).toMatchObject({ ended: 'cancel', kept: 0, notes: [] });
  expect(pressedWhileOpen).toBe(true);
  expect(chat.mock.calls[2][5]?.signal?.aborted).toBe(true);
  expect(ide.stack.depth).toBe(0);
});

test('programmatic cleanup closes the judging dialog without marking it cancelled', async () => {
  const hold = holdDialog(document, 'Comparing 2 attempts');
  expect(document.querySelector('.dlg98')).not.toBeNull();
  hold.close();
  expect(document.querySelector('.dlg98')).toBeNull();
  expect(hold.cancelled()).toBe(false);
  expect(await hold.result).toBe('closed');
});

test('a judge reply cannot apply a change to a project opened during judging', async () => {
  vi.useFakeTimers();
  const { ide, chat, run } = setupJudging();
  let answer!: (s: string) => void;
  chat.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
  const result = run();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(chat).toHaveBeenCalledTimes(3);
  const replacement = structuredClone(ide.project);
  replacement.forms[0].props.Caption = 'Replacement project';
  ide.setProject(replacement);
  answer('BEST: 2');

  expect(await result).toMatchObject({ ended: 'cancel', kept: 0, notes: [] });
  expect(replacement.forms[0].props.Caption).toBe('Replacement project');
  expect(ide.stack.depth).toBe(0);
});

test.each([
  { name: 'uses the selected passing attempt', reply: async () => 'BEST: 2', expected: 'Second attempt' },
  { name: 'uses the first passing attempt when the request fails', reply: async () => { throw new Error('Provider unavailable'); }, expected: 'First attempt' },
])('the improvement judge $name', async ({ reply, expected }) => {
  const { form, chat, run } = setupJudging();
  chat.mockImplementationOnce(reply);
  expect(await run()).toMatchObject({ ended: 'done', kept: 1 });
  expect(form.props.Caption).toBe(expected);
});

test('a round after which the game stops is undone', async () => {
  const { ide, form, c } = setup({ rounds: 2 });
  const r = await improveLoop(ide, c, fake(ide, form.id, { games: ['the game shows no sprites any more', null] }).steps);
  expect(r.notes.map(n => n.outcome)).toEqual(['undone', 'kept']);
  expect(r.notes[0].why).toBe('the game shows no sprites any more');
  expect(form.code).toBe("' start\n' idea 2");
});

test('the time limit ends the run between rounds', async () => {
  const { ide, form, c } = setup({ rounds: 50, minutes: 3 });
  const r = await improveLoop(ide, c, fake(ide, form.id, { clock: { t: 0 } }).steps);
  expect(r.ended).toBe('time');
  expect(r.notes.length).toBeLessThan(5);
  expect(improveSummary(r, c)).toContain('time limit of 3 minutes');
});

test('the time limit prevents later attempts and rolls back an unverified round', async () => {
  const before = setup({ rounds: 1, minutes: 1, forks: 3 });
  let now = 0;
  const first = fake(before.ide, before.form.id);
  const ask = first.steps.propose;
  first.steps.now = () => now;
  first.steps.propose = async (...args) => { now += 65_000; return ask(...args); };
  expect(await improveLoop(before.ide, before.c, first.steps)).toMatchObject({ ended: 'time', kept: 0 });
  expect(first.asked).toHaveLength(1);
  expect(before.form.code).toBe("' start");

  const during = setup({ rounds: 2, minutes: 1 });
  now = 0;
  const next = fake(during.ide, during.form.id);
  const check = next.steps.check;
  next.steps.now = () => now;
  next.steps.check = async (...args) => { if (next.checked.length) now += 65_000; return check(...args); };
  expect(await improveLoop(during.ide, during.c, next.steps)).toMatchObject({ ended: 'time', kept: 1 });
  expect(during.form.code).toBe("' start\n' idea 1");
  expect(next.snaps).toEqual([0, 1]);
});

test('the time limit aborts an outstanding model request', async () => {
  vi.useFakeTimers();
  const { ide, chat, run } = setupJudging({ minutes: 1 });
  chat.mockReset().mockImplementation(() => new Promise(() => {}));
  let ended: string | undefined;
  const done = run().then(r => { ended = r.ended; });
  try {
    await vi.waitFor(() => expect(chat).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).toBe('time');
    expect(chat.mock.calls[0][5]?.signal?.aborted).toBe(true);
    expect(ide.stack.depth).toBe(0);
  } finally {
    [...document.querySelectorAll('.dlg98 button')].find(b => b.textContent === 'Cancel')?.dispatchEvent(new MouseEvent('click'));
    await done;
    vi.useRealTimers();
  }
});

test('an unusable answer after the deadline cannot start a repair while the timer is pending', async () => {
  vi.useFakeTimers();
  const { chat, run } = setupJudging({ minutes: 1, forks: 1 });
  const start = Date.now();
  chat.mockReset().mockImplementationOnce(async () => {
    vi.setSystemTime(start + 65_000);
    return 'This answer is not JSON';
  }).mockResolvedValueOnce(proposalReply('Unexpected repair'));
  try {
    expect(await run()).toMatchObject({ ended: 'time', kept: 0 });
    expect(chat).toHaveBeenCalledOnce();
  } finally { vi.useRealTimers(); }
});

test('the requests: the goal and round, the history shortened past FULL_HISTORY rounds', () => {
  const p = improvePrompt('Nicer look', 2, 4, []);
  expect(p).toContain('round 2 of 4');
  expect(p).toContain('The goal of the run: Nicer look');
  expect(p).toContain('Make ONE improvement');
  const long = 'x'.repeat(200);
  const notes: RoundNote[] = Array.from({ length: FULL_HISTORY + 2 }, (_, i) => ({ round: i + 1, outcome: 'kept', what: long }));
  const lines = historyText(notes);
  expect(lines[0].length).toBeLessThan(90);
  expect(lines.at(-1)).toContain(long);
});

test('a plan reply: steps kept, unusable tests dropped from their step', () => {
  const r = parseImprovePlan('```json\n{"items":[{"title":"Add a score","test":{"name":"s","steps":[{"click":"cmdGo"}],"expect":[{"control":"lblScore","shows":"10"}]}},'
    + '{"title":"Dark look","test":null},{"title":"Bad test","test":{"steps":[]}},{"nope":1}]}\n```');
  expect(r.value?.map(i => i.title)).toEqual(['Add a score', 'Dark look', 'Bad test']);
  expect(r.value?.[0].test?.name).toBe('s');
  expect(r.value?.[2].test).toBeUndefined();
  expect(parseImprovePlan('{"items":[]}').problems[0]).toContain('"items"');
  expect(parseImprovePlan('no json').jsonReason).toBeTruthy();
});

test('ranking, the game problem, the run folder and the report', () => {
  const c = (problems: number): Candidate => ({ what: '', problems });
  expect(rank([c(0), c(3), c(1)], [{ ok: false, passed: 2 }, { ok: true, passed: 1 }, { ok: true, passed: 1 }])).toEqual([2, 1, 0]);
  expect(gameProblem(null, 3)).toBeNull();
  expect(gameProblem({ game: '', camera: '', sprites: [], spriteCount: 0, actions: [], printed: [] }, 3)).toBe('the game shows no sprites any more');
  expect(gameProblem({ game: '', camera: '', sprites: [], spriteCount: 2, actions: [{ what: 'Left click', got: '', changed: [], printed: [], error: 'run-time error 91' }], printed: [] }, 3))
    .toBe('the game stopped with run-time error 91 (left click)');
  expect(runFolder(null, 'P', new Date())).toBeNull();
  const f = runFolder('C:\\Games\\Space.vbb', 'Project1', new Date(2026, 11, 6, 14, 5))!;
  expect(f.run).toBe('C:\\Games\\Improve\\Space 2026-12-06 1405');
  const html = reportHtml({ project: 'Space <1>', goal: 'Fun', started: 'now', settings: 's', notes: [{ round: 1, outcome: 'kept', what: 'Score' }],
    pictures: new Map([[1, 'data:image/png;base64,AA']]), files: new Map([[1, 'round-01.vbb']]) });
  expect(html).toContain('Space &lt;1&gt;');
  expect(html).toContain('round-01.vbb');
  expect(html).toContain('<img src="data:image/png;base64,AA"');
});

async function saveImprovement(backend: BrowserBackend, caption: string) {
  const { ide, c } = setup({ rounds: 1, tryAfter: false, effort: 'quick', snapshots: true, goal: `Goal for ${caption}` });
  ide.filePath = '/projects/Space.vbb';
  const settings = { ...defaultAiSettings(), model: 'fake-model', vision: false as const, formPicture: 'off' as const };
  const chat = vi.spyOn(backend, 'aiChat').mockResolvedValueOnce(JSON.stringify({ ops: [{ op: 'form', props: { Caption: caption } }] }));
  try { return await runImprove(ide, backend, settings, document, c, { quiet: true }); }
  finally { chat.mockRestore(); }
}

function desktopFileBackend(): BrowserBackend {
  const backend = new BrowserBackend();
  // The in-memory mkdir has the same exclusive-create contract as the desktop backend.
  Object.defineProperty(backend, 'kind', { value: 'tauri' });
  return backend;
}

test.each(['browser', 'desktop'])('two %s improvement runs saved at the same time preserve each snapshot, report and log', async (kind) => {
  vi.setSystemTime(new Date(2026, 11, 6, 14, 5));
  try {
    const desktop = kind === 'desktop' ? desktopFileBackend() : null;
    await desktop?.fsMkDir('/projects');
    const first = await saveImprovement(desktop ?? new BrowserBackend(), 'First run');
    const second = await saveImprovement(desktop ?? new BrowserBackend(), 'Second run');
    const browser = new BrowserBackend();
    const { dirs } = await browser.listDir('/projects/Improve');
    expect(dirs).toHaveLength(2);
    for (const [run, caption] of [[first, 'First run'], [second, 'Second run']] as const) {
      expect(run.kept).toBe(1);
      const dir = dirs.map(name => `/projects/Improve/${name}`).find(path => run.summary.split('\n').includes(path));
      expect(dir).toBeDefined();
      expect((await browser.listDir(dir!)).files.map(f => f.name)).toEqual(['log.txt', 'report.html', 'round-00.vbb', 'round-01.vbb']);
      expect(parseProject(await browser.readTextFile(`${dir}/round-01.vbb`)).forms[0].props.Caption).toBe(caption);
      expect(await browser.readTextFile(`${dir}/report.html`)).toContain(`Goal for ${caption}`);
      expect(await browser.readTextFile(`${dir}/log.txt`)).toContain(`Goal for ${caption}`);
    }
  } finally {
    vi.useRealTimers();
    localStorage.clear();
  }
});

test('an improvement run leaves an old snapshot alone when a fresh directory cannot be created', async () => {
  vi.setSystemTime(new Date(2026, 11, 6, 14, 5));
  const backend = desktopFileBackend();
  const old = '/projects/Improve/Space 2026-12-06 1405';
  try {
    await backend.fsMkDir('/projects');
    await backend.fsMkDir('/projects/Improve');
    await backend.fsMkDir(old);
    await backend.writeTextFile(`${old}/round-01.vbb`, 'previous snapshot');
    const mkdir = backend.fsMkDir.bind(backend);
    vi.spyOn(backend, 'fsMkDir').mockImplementation(path => path === '/projects/Improve' || path === old ? mkdir(path) : Promise.reject(new Error('70|Permission denied')));
    const result = await saveImprovement(backend, 'Second run');
    expect(await backend.readTextFile(`${old}/round-01.vbb`)).toBe('previous snapshot');
    expect((await backend.listDir(old)).files.map(f => f.name)).toEqual(['round-01.vbb']);
    expect(result.kept).toBe(1);
    expect(result.summary).not.toContain('Each kept round was saved');
    expect(result.summary).toContain('Permission denied');
  } finally {
    vi.useRealTimers();
    localStorage.clear();
  }
});

test('the improvement summary reports partial saves when the report cannot be written', async () => {
  const backend = new BrowserBackend();
  const write = backend.writeTextFile.bind(backend);
  vi.spyOn(backend, 'writeTextFile').mockImplementation((path, text) => path.endsWith('/report.html') ? Promise.reject(new Error('Permission denied')) : write(path, text));
  try {
    const result = await saveImprovement(backend, 'Saved without a report');
    const { dirs: [dir] } = await backend.listDir('/projects/Improve');
    const path = `/projects/Improve/${dir}`;
    expect((await backend.listDir(path)).files.map(f => f.name)).toEqual(['log.txt', 'round-00.vbb', 'round-01.vbb']);
    expect(result.summary).toContain(path);
    expect(result.summary).toContain('Could not save report.html: Permission denied');
    expect(result.summary).not.toContain('Each kept round was saved, with a report');
  } finally { localStorage.clear(); }
});

test('the dialog asks for a goal before it starts, keeps the rounds within limits, and has no snapshots for an unsaved project', async () => {
  const shown = improveDialog(document, [{ id: 'a', name: 'Form1' }], 'a', false);
  const start = () => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'Start')!.click();
  start();
  await new Promise(r => setTimeout(r, 0));
  expect(document.body.textContent).toContain('Say what the rounds should work toward');
  [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'OK')!.click();
  await new Promise(r => setTimeout(r, 0));
  (document.querySelector('.aiimp-goal') as HTMLTextAreaElement).value = 'More levels';
  (document.querySelector('[aria-label="Rounds"]') as HTMLInputElement).value = '999';
  start();
  expect(await shown).toMatchObject({ goal: 'More levels', rounds: 100, formId: 'a', tryAfter: true, plan: true, forks: 1, minutes: 0, snapshots: false });
});

test('the dialog: the plan size and "until the plan is done", off without a plan, kept for next time', async () => {
  const shown = improveDialog(document, [{ id: 'a', name: 'Form1' }], 'a', false);
  const size = document.querySelector<HTMLSelectElement>('[aria-label="Plan size"]')!;
  const until = [...document.querySelectorAll<HTMLLabelElement>('.aiimp label')].find(l => l.textContent?.startsWith('Keep going until the plan is done'))!;
  const untilBox = (until.control ?? until.parentElement!.querySelector('input'))! as HTMLInputElement;
  const planBox = [...document.querySelectorAll<HTMLLabelElement>('.aiimp label')].find(l => l.textContent?.startsWith('Plan the steps first'))!;
  const planInput = (planBox.control ?? planBox.parentElement!.querySelector('input'))! as HTMLInputElement;
  expect(size.value).toBe('small');
  size.value = 'roadmap'; size.dispatchEvent(new Event('change'));
  expect(document.querySelector('.aiimp')!.textContent).toContain('A long roadmap of up to 30 steps');
  planInput.click();
  expect(size.disabled).toBe(true);
  expect(untilBox.disabled).toBe(true);
  planInput.click();
  untilBox.click();
  (document.querySelector('.aiimp-goal') as HTMLTextAreaElement).value = 'More levels';
  [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'Start')!.click();
  expect(await shown).toMatchObject({ plan: true, planSize: 'roadmap', untilPlanDone: true });
  const again = improveDialog(document, [{ id: 'a', name: 'Form1' }], 'a', false);
  expect(document.querySelector<HTMLSelectElement>('[aria-label="Plan size"]')!.value).toBe('roadmap');
  [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === 'Cancel')!.click();
  expect(await again).toBeNull();
});
