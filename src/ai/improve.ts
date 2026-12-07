// AI > Improve the Program: a long run of small improvements to the open program, round after round, toward a goal in the
// user's words ("more fun to play", "a nicer look").
//
// - A plan first: the AI lists the next steps toward the goal, each with a test case where the result can be checked (clicks
//   and typing, then what a Label, TextBox or MsgBox shows). Every few kept rounds (the plan size says how many), and when
//   the plan runs out, a review round looks at the program as it is now (its picture too) and plans the next steps. A large
//   plan or a roadmap plans many steps at once; "until the plan is done" ends the run when its steps are built.
// - Each round builds the next step. With forks, it asks for up to MAX_FORKS different attempts; each is tried on a copy of
//   the project (run, its test cases, the game check), and the best one that passes is applied (an AI judge picks between
//   several that pass).
// - The applied attempt is tried for real (runAndFix): run-time errors and failed test cases go to the AI to fix. The test
//   cases of every kept round stay in the suite, so a later round that breaks an earlier one is fixed or undone.
// - A form with a GameView is also played with the mouse (probeGame): a round after which the game stops or shows nothing is
//   undone.
// - Each kept round is its own undo step. With a saved project, the project is saved after each kept round (round-03.vbb,
//   in Improve\<name> <time> next to it) with a report.html: open any round and start a new run from it to branch off.
// - The run stops after its last round, at its time limit, on Cancel in any of its dialogs, or after STUCK_AFTER rounds in a
//   row that came to nothing.
import type { Backend } from '../backend/backend';
import type { IdeState } from '../ide/ideState';
import { sessionLog } from '../ide/sessionLog';
import { check } from '../ide/projectDialogs';
import { newId } from '../model/controls';
import { serializeProject } from '../model/serialize';
import type { FormDef, Project } from '../model/types';
import { messageBox98, showDialog98 } from '../ui98/dialogs';
import { h } from '../ui98/dom';
import { exclusive, formPictures, holdDialog, onAiAbort, picturesOn, runFormConversation, runJsonConversation, settingsOrSetup, type FormProposal } from './askDialog';
import { stripThinking } from './clean';
import { buildFormRequest } from './context';
import { liveContextTokens } from './detect';
import { EFFORT_HINTS, EFFORT_LABELS, EFFORT_LEVELS, withEffort, type EffortLevel } from './effortLevels';
import { describeOps, formOpsToCommand } from './formMode';
import { gameFormOf, probeGame, type ProbeResult } from './gameProbe';
import { THINKING_LABELS } from './optionsTab';
import { clock, progressDialog, runAndFix, runPlanTests, tryProgram, type RunAndFixResult } from './runAndFix';
import type { AiSettings } from './settings';
import type { ChatMessage, ContentPart } from './types';
import { expectText, jsonOf, parseTestCase, stepsText, type PlanTest } from './wizardPlan';
import './improveDialog.css';

/** One step of the plan: what to improve, and the test case that shows it is done (none when nothing visible can show it). */
export interface PlanItem { title: string; test?: PlanTest }

/** What one round did: kept (and checked, or not tried), undone (and why), or nothing (the AI gave no usable change). */
export interface RoundNote { round: number; outcome: 'kept' | 'undone' | 'nothing'; what: string; why?: string;
  /** The plan step it built. */ item?: string }

export interface ImproveChoices {
  goal: string;
  rounds: number;
  /** The form whose look and code the rounds change. */
  formId: string;
  /** Try the program after each round and let the AI fix run-time errors and failed test cases; undo the round if they stay. */
  tryAfter: boolean;
  effort: EffortLevel;
  /** Plan the steps first (with test cases), and review the plan every REVIEW_EVERY kept rounds. */
  plan: boolean;
  /** Attempts per round (1: no forks). */
  forks: number;
  /** Stop after this many minutes (0: no limit). */
  minutes: number;
  /** Save the project after each kept round, with a report (only for a saved project). */
  snapshots: boolean;
  /** How big a plan the AI makes (with `plan`): its most steps and how often it is reviewed. Default small. */
  planSize?: PlanSize;
  /** Run until the plan is done (with `plan`): `rounds` is then only the most; the plan is not made anew when it runs out. */
  untilPlanDone?: boolean;
}

/** How much the AI plans first: a few steps at a time, or a long plan carried out over many rounds. */
export type PlanSize = 'small' | 'large' | 'roadmap';
export const PLAN_SIZES: readonly PlanSize[] = ['small', 'large', 'roadmap'];
export const PLAN_SIZE_INFO: Record<PlanSize, { label: string; maxItems: number; reviewEvery: number; hint: string }> = {
  small: { label: 'Short', maxItems: 6, reviewEvery: 4, hint: 'A few steps at a time, planned anew as the program changes.' },
  large: { label: 'Large', maxItems: 15, reviewEvery: 6, hint: 'Up to 15 steps planned at once, looked at again every 6 kept rounds.' },
  roadmap: { label: 'Roadmap', maxItems: 30, reviewEvery: 8, hint: 'A long roadmap of up to 30 steps (what is missing, then features, then polish), looked at again every 8 kept rounds. Takes a long time.' },
};
const sizeInfo = (c: { planSize?: PlanSize }) => PLAN_SIZE_INFO[c.planSize ?? 'small'] ?? PLAN_SIZE_INFO.small;

export const MIN_ROUNDS = 1;
export const MAX_ROUNDS = 100;
export const DEFAULT_ROUNDS = 5;
export const MAX_FORKS = 3;
/** Rounds in a row that came to nothing (undone, no usable answer) before the run gives up. */
export const STUCK_AFTER = 3;
/** Fixes the try after a round may make before the round is undone. */
export const FIX_ROUNDS = 2;
/** Kept rounds between two reviews of the plan. */
export const REVIEW_EVERY = 4;
/** The most steps one plan keeps. */
export const MAX_PLAN_ITEMS = 6;
/** The newest rounds the request lists in full; older ones in a few words. */
export const FULL_HISTORY = 8;
/** The most test cases the suite keeps (the oldest go first). */
export const MAX_SUITE = 12;

export const GOALS: readonly { label: string; text: string }[] = [
  { label: 'More fun to play', text: 'Make the game more fun to play: better feedback when something happens, a score that matters, rising difficulty, a clear game over and a way to play again.' },
  { label: 'A nicer look', text: 'Make the program look nicer and more polished: colours, fonts, alignment, spacing and clear texts, without changing what it does.' },
  { label: 'Fewer bugs', text: 'Make the program more robust: check what the user types, handle empty and wrong input, and remove anything that can go wrong at run time.' },
  { label: 'More features', text: 'Add the useful features a user of this kind of program would expect, one at a time.' },
  { label: 'Easier to use', text: 'Make the program easier to use: clear captions, access keys, a sensible tab order, tooltips, a status line and helpful messages.' },
];

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const testLine = (t: PlanTest) => `${t.name}: ${stepsText(t)}; then ${expectText(t)}`;

/** The earlier rounds for a request: the newest FULL_HISTORY in full, older ones in a few words. */
export function historyText(history: readonly RoundNote[]): string[] {
  const cut = Math.max(0, history.length - FULL_HISTORY);
  return history.map((n, i) => {
    const what = i < cut ? short(n.what, 60) : n.what;
    const why = n.why ? (i < cut ? short(n.why, 50) : n.why) : '';
    return n.outcome === 'kept' ? `- Round ${n.round} (kept): ${what}`
      : n.outcome === 'undone' ? `- Round ${n.round} (undone${why ? `: ${why}` : ''}; do not try it the same way again): ${what}`
        : `- Round ${n.round}: no change${why ? ` (${why})` : ''}.`;
  });
}

/** The request of one round: the goal, what earlier rounds did and tried, the plan step and its tests, and ONE improvement now. */
export function improvePrompt(goal: string, round: number, total: number, history: readonly RoundNote[], item?: PlanItem, suite: readonly PlanTest[] = []): string {
  const earlier = historyText(history);
  return [
    `This is round ${round} of ${total} of an improvement run on this program. Each round makes one improvement.`,
    `The goal of the run: ${goal.trim()}`,
    ...(earlier.length ? ['', 'Earlier rounds of this run:', ...earlier] : []),
    '',
    ...(item ? [
      `This round's step of the plan: ${item.title}`,
      ...(item.test ? [`When you are done, the program is tested from a fresh start like this, and it must pass:\n- ${testLine(item.test)}`] : []),
      ...(suite.length ? ['These tests of earlier rounds must still pass:', ...suite.map(t => `- ${testLine(t)}`)] : []),
      '',
      'Make this improvement now: a complete change that works on its own. Use the control names the step and its test name. '
        + 'Keep everything that already works, and keep the controls and code the earlier rounds added unless this step needs to change them.',
    ] : [
      ...(suite.length ? ['These tests of earlier rounds must still pass:', ...suite.map(t => `- ${testLine(t)}`), ''] : []),
      'Make ONE improvement now that brings the program closer to the goal: a small, complete change that works on its own '
        + '(a feature, a fix or polish), not one an earlier round made or tried. Keep everything that already works, '
        + 'and keep the controls and code the earlier rounds added unless this improvement needs to change them.',
    ]),
    'Put one short sentence in "explanation" saying what you improved, for the user.',
  ].join('\n');
}

/** Added to the request of the second and later attempt of a round (forks). */
export function forkNote(attempt: number, of: number, earlier: readonly string[]): string {
  return `\n\nThis is attempt ${attempt} of ${of} for this round; the best attempt is kept. `
    + (earlier.length ? `The other attempts did this:\n${earlier.map(w => `- ${w}`).join('\n')}\nTake a clearly different approach than they did, and make it good.` : 'Take your own approach.');
}

/** The system message of a plan request: `size` says how many steps (a roadmap orders them in phases). */
export function planSystem(size: PlanSize = 'small'): string {
  const max = PLAN_SIZE_INFO[size].maxItems;
  const count = size === 'small' ? `- 3 to ${max} steps, most valuable first, each small enough for one round, each bringing the program closer to the goal.`
    : `- ${size === 'roadmap' ? 'A roadmap of 10' : '6'} to ${max} steps that together reach the goal, each small enough for one round. `
      + 'Order them so each builds on the ones before: first what is missing or wrong, then the features, then polish. Plan the whole way, not only the next few steps.';
  return PLAN_SYSTEM.replace(/^- 3 to \d+ steps.*$/m, count);
}

export const PLAN_SYSTEM = `You plan the next steps of an improvement run on a small VB6 program in VibeBasic. Each step is built by a separate request, one step per round, and checked by running the program. Answer with ONLY one JSON object, no prose:
{"items": [
  {"title": "Add lblScore at the top, showing \\"Score: 0\\", and add 10 to it in cmdHit_Click",
   "test": {"name": "a hit scores 10", "steps": [{"click": "cmdHit"}], "expect": [{"control": "lblScore", "shows": "Score: 10"}]}},
  {"title": "Give the form a dark background and light text", "test": null}
]}
Rules:
- 3 to ${MAX_PLAN_ITEMS} steps, most valuable first, each small enough for one round, each bringing the program closer to the goal.
- Never repeat a step an earlier round made, and do not plan again what an earlier round tried and had undone, unless in a clearly different way.
- Name new controls with their VB6 prefix in the title (lblScore, cmdRestart); the build uses these names.
- "test": a test case that shows the step is done, from a freshly started program, or null when nothing a test can see changes (looks, sounds, games played with keys or the mouse).
  - "steps": {"set": control, "value": text} types into a TextBox or ComboBox ("1"/"0" for a CheckBox, any value selects an OptionButton); {"click": control} clicks a CommandButton, CheckBox or OptionButton.
  - "expect": {"control", "shows"}: the Caption of a Label or the Text of a TextBox must contain it (a ListBox: one of its items); {"msgbox": "word"}: a MsgBox containing the word must come up.
  - Only test what the program shows in its controls or a MsgBox: no files, timers, random numbers, dates or the clock.`;

/** The plan in a reply: its steps (at most `max`), with test cases that cannot be used left out (the step stays). */
export function parseImprovePlan(reply: string, max = MAX_PLAN_ITEMS): { value: PlanItem[] | null; problems: string[]; jsonReason: string | null } {
  let raw: unknown;
  try { raw = jsonOf(reply); } catch (e) { return { value: null, problems: [], jsonReason: e instanceof Error ? e.message : String(e) }; }
  const list = raw && typeof raw === 'object' ? (Array.isArray(raw) ? raw : (raw as Record<string, unknown>).items) : null;
  if (!Array.isArray(list)) return { value: null, problems: [], jsonReason: 'no "items" list' };
  const items: PlanItem[] = [];
  for (const [i, x] of list.entries()) {
    const o = (x ?? {}) as Record<string, unknown>;
    const title = typeof x === 'string' ? x.trim() : typeof o.title === 'string' ? o.title.trim() : '';
    if (!title) continue;
    const t = o.test && typeof o.test === 'object' ? parseTestCase(o.test, i) : null;
    items.push({ title, ...(t && !t.bad.length ? { test: t.test } : {}) });
    if (items.length >= max) break;
  }
  return items.length ? { value: items, problems: [], jsonReason: null } : { value: null, problems: [`Give 3 to ${max} "items", each with a "title".`], jsonReason: null };
}

/** The request for a plan (`review`: the program has changed since the last plan, look at it as it is now). */
export function planPrompt(goal: string, history: readonly RoundNote[], remaining: readonly PlanItem[], review: boolean): string {
  const earlier = historyText(history);
  return [
    review ? 'Review the program as it is now, after the rounds below, and plan its next steps toward the goal.'
      : 'Plan the first steps of an improvement run on this program.',
    `The goal of the run: ${goal.trim()}`,
    ...(earlier.length ? ['', 'Rounds so far:', ...earlier] : []),
    ...(remaining.length ? ['', 'Steps still in the old plan (keep, change or drop them):', ...remaining.map(r => `- ${r.title}`)] : []),
    ...(review ? ['', 'First find what is weakest now for the goal (in the code, the form and its picture), then plan the steps that fix that.'] : []),
  ].join('\n');
}

/** One attempt of a round, not applied yet. */
export interface Candidate { what: string; problems: number; data?: unknown }
/** How an attempt did when it was tried on a copy: ok (no error, its tests passed, the game works), tests passed, why not. */
export interface Evaluation { ok: boolean; passed: number; why?: string }

/** The AI and the checks of a run, replaceable in tests. */
export interface ImproveSteps {
  /** A plan (null: none came, the round goes on without a step). */
  plan(prompt: string, review: boolean): Promise<PlanItem[] | null | 'cancel'>;
  /** One attempt, not applied (null: no usable answer). */
  propose(prompt: string, round: number, attempt: number): Promise<Candidate | null | 'cancel'>;
  /** Tries an attempt on a copy of the project with `tests`. */
  evaluate(c: Candidate, tests: readonly PlanTest[], attempt: number): Promise<Evaluation | 'cancel'>;
  /** The index of the best passing attempt, or 'cancel' when the user stops judging. */
  judge(cands: readonly Candidate[], item: PlanItem | undefined): Promise<number | 'cancel'>;
  /** Applies an attempt to the project (one undo step). */
  apply(c: Candidate, round: number): void;
  /** Tries the program for real and fixes run-time errors and failed tests (runAndFix); `dropped` is told tests it left out. */
  check(tests: readonly PlanTest[], request: string, dropped: (t: PlanTest) => void): Promise<RunAndFixResult>;
  /** The game check: what went wrong, null when the game works (or there is no game), 'cancel'. */
  game(): Promise<string | null | 'cancel'>;
  /** After a kept round (and round 0 at the start): saves the project and the report. */
  snapshot(round: number, notes: readonly RoundNote[]): Promise<void>;
  /** Milliseconds now (the time limit). */
  now(): number;
}

export interface ImproveResult { notes: RoundNote[]; ended: 'done' | 'cancel' | 'stuck' | 'time'; kept: number; suite: number }

/** Ranks evaluated attempts: passing first, then more tests passed, then fewer problems. */
export function rank(cands: readonly Candidate[], evals: readonly Evaluation[]): number[] {
  return cands.map((_, i) => i).sort((a, b) => Number(evals[b].ok) - Number(evals[a].ok) || evals[b].passed - evals[a].passed || cands[a].problems - cands[b].problems || a - b);
}

/**
 * The loop. `log` gets each line for the progress dialogs; `progress` is told when a round starts; `suite`: test cases that
 * already pass and must keep passing (the AI Wizard's plan). A round is undone by undoing back to the depth the stack had
 * when it began.
 */
export async function improveLoop(ide: IdeState, c: ImproveChoices, steps: ImproveSteps,
  o: { log?: (text: string) => void; progress?: (round: number) => void; suite?: readonly PlanTest[]; deadlineReached?: () => boolean } = {}): Promise<ImproveResult> {
  const notes: RoundNote[] = [];
  let suite: PlanTest[] = (o.suite ?? []).slice(-MAX_SUITE);
  let plan: PlanItem[] = [];
  let planned = false, hadPlan = false, keptSinceReview = 0, missed = 0;
  const project = ide.project;
  const log = (t: string) => o.log?.(t);
  const deadline = c.minutes > 0 ? steps.now() + c.minutes * 60_000 : Infinity;
  const deadlineReached = o.deadlineReached ?? (() => steps.now() >= deadline);
  const end = (ended: ImproveResult['ended']): ImproveResult => ({ notes, ended, kept: notes.filter(n => n.outcome === 'kept').length, suite: suite.length });
  const stopReason = () => {
    if (ide.project !== project) return 'cancel';
    if (deadlineReached()) {
      log(`The time limit of ${c.minutes} minutes is reached.`);
      return 'time';
    }
    return null;
  };
  const undoTo = (depth: number) => { while (ide.stack.depth > depth && ide.stack.undo()) { /* back to the start of the round */ } };
  const forks = Math.max(1, Math.min(MAX_FORKS, Math.round(c.forks) || 1));
  const { reviewEvery } = sizeInfo(c);
  const untilDone = c.plan && !!c.untilPlanDone;
  await steps.snapshot(0, notes);
  for (let round = 1; round <= c.rounds; round++) {
    const beforeRound = stopReason();
    if (beforeRound) return end(beforeRound);
    // until the plan is done: a plan that has run out (or a review that left nothing) ends the run
    if (untilDone && planned && !plan.length) { log(hadPlan ? 'The plan is done.' : 'No plan came, so there is no plan to carry out.'); return end('done'); }
    o.progress?.(round);
    if (c.plan && (!plan.length || keptSinceReview >= reviewEvery)) {
      const review = planned;
      log(review ? 'Reviewing the program and planning the next steps...' : 'Planning the steps toward the goal...');
      const p = await steps.plan(planPrompt(c.goal, notes, plan, review), review);
      const stop = stopReason();
      if (p === 'cancel' || stop) return end(stop ?? 'cancel');
      if (p?.length) {
        plan = [...p];
        hadPlan = true;
        log(`The plan: ${plan.map((x, i) => `${i + 1}. ${x.title}${x.test ? ' (with a test)' : ''}`).join('  ')}`);
      } else if (review && plan.length) log('No usable plan came from the review; the old plan goes on.');
      else log('No usable plan came; this round chooses its own improvement.');
      planned = true;
      keptSinceReview = 0;
    }
    const item = c.plan ? plan.shift() : undefined;
    // until the plan is done, the rounds left are the plan's steps left
    const total = untilDone && item ? Math.min(c.rounds, round + plan.length) : c.rounds;
    const prompt = improvePrompt(c.goal, round, total, notes, item, suite);
    const tests = [...suite, ...(item?.test ? [item.test] : [])];
    log(`Round ${round} of ${total}: ${item ? item.title : 'asking for an improvement'}`);
    const cands: Candidate[] = [];
    for (let a = 1; a <= forks; a++) {
      if (a > 1) log(`Round ${round}: attempt ${a} of ${forks}...`);
      const x = await steps.propose(a > 1 ? prompt + forkNote(a, forks, cands.map(k => k.what)) : prompt, round, a);
      const stop = stopReason();
      if (x === 'cancel' || stop) return end(stop ?? 'cancel');
      if (x) cands.push(x);
    }
    if (!cands.length) {
      notes.push({ round, outcome: 'nothing', what: '', why: 'the AI gave no usable change', ...(item ? { item: item.title } : {}) });
      log(`Round ${round}: no change (the AI gave no usable change).`);
      if (++missed >= STUCK_AFTER) return end('stuck');
      continue;
    }
    let pick = cands[0], best = '';
    if (cands.length > 1) {
      const evals: Evaluation[] = [];
      for (const [i, k] of cands.entries()) {
        const e = await steps.evaluate(k, tests, i + 1);
        const stop = stopReason();
        if (e === 'cancel' || stop) return end(stop ?? 'cancel');
        evals.push(e);
        log(`Attempt ${i + 1} (${short(k.what, 80)}): ${e.ok ? `passes${tests.length ? `, ${e.passed} of ${tests.length} tests` : ''}` : `fails: ${e.why ?? 'it does not work'}`}.`);
      }
      const order = rank(cands, evals);
      const top = order.filter(i => evals[i].ok && evals[i].passed === evals[order[0]].passed);
      let chosen = order[0];
      if (top.length > 1) {
        const j = await steps.judge(top.map(i => cands[i]), item);
        const stop = stopReason();
        if (j === 'cancel' || stop) return end(stop ?? 'cancel');
        chosen = top[Math.max(0, Math.min(top.length - 1, j))];
        log(`The AI judge picked attempt ${chosen + 1} of the ${top.length} that pass.`);
      }
      pick = cands[chosen];
      best = `attempt ${chosen + 1} of ${cands.length}`;
    }
    const start = ide.stack.depth;
    steps.apply(pick, round);
    const what = pick.what;
    log(`Round ${round}: ${what}${best ? ` (${best})` : ''}`);
    const keep = async (parts: string[] = []) => {
      missed = 0;
      keptSinceReview++;
      const note = [best, ...parts].filter(Boolean).join(', ');
      notes.push({ round, outcome: 'kept', what: what + (note ? ` (${note})` : ''), ...(item ? { item: item.title } : {}) });
      log(`Round ${round}: kept${note ? ` (${note})` : ''}.`);
      await steps.snapshot(round, notes);
    };
    const undo = (why: string): boolean => {
      undoTo(start);
      notes.push({ round, outcome: 'undone', what, why, ...(item ? { item: item.title } : {}) });
      log(`Round ${round}: undone, because ${why}`);
      return ++missed >= STUCK_AFTER;
    };
    if (!c.tryAfter) { await keep(); continue; }
    log(`Round ${round}: trying the program${tests.length ? ` with ${tests.length} test case${tests.length === 1 ? '' : 's'}` : ''}...`);
    const dropped: PlanTest[] = [];
    const r = await steps.check(tests, item?.title ?? c.goal, t => dropped.push(t));
    if (ide.project !== project) return end('cancel');
    const afterTrial = stopReason();
    if (r.outcome === 'cancel' || afterTrial) { undo('the run was stopped while it was tried'); return end(afterTrial ?? 'cancel'); }
    if (r.outcome === 'still failing' || r.outcome === 'gave up') {
      if (undo((r.detail ?? 'it stopped with an error').split('\n')[0])) return end('stuck');
      continue;
    }
    const g = await steps.game();
    if (ide.project !== project) return end('cancel');
    const afterGame = stopReason();
    if (g === 'cancel' || afterGame) { undo('the run was stopped while the game was played'); return end(afterGame ?? 'cancel'); }
    if (g) { if (undo(g)) return end('stuck'); continue; }
    // the suite: tests found wrong go, this round's test joins
    const gone = new Set(dropped.map(t => t.name));
    suite = suite.filter(t => !gone.has(t.name));
    if (item?.test && !gone.has(item.test.name)) suite = [...suite, item.test].slice(-MAX_SUITE);
    const t = r.tests;
    await keep(r.outcome === 'blocked' ? [`not tried all the way: it uses ${r.detail}`]
      : [r.fixed ? `after ${r.fixed === 1 ? 'one fix' : `${r.fixed} fixes`}` : '', t?.total ? `${t.passed} of ${t.total} test${t.total === 1 ? '' : 's'} pass${t.passed === 1 && t.total === 1 ? 'es' : ''}` : '']);
  }
  return end(stopReason() ?? 'done');
}

/** What the run did, for the message box at the end and the session log. */
export function improveSummary(r: ImproveResult, c: ImproveChoices, folder?: string | null): string {
  const head = r.ended === 'cancel' ? 'The improvement run was stopped.'
    : r.ended === 'stuck' ? `The improvement run stopped after ${STUCK_AFTER} rounds in a row that came to nothing.`
      : r.ended === 'time' ? `The improvement run reached its time limit of ${c.minutes} minutes.`
        : 'The improvement run is done.';
  const count = `${r.kept} of ${r.notes.length} round${r.notes.length === 1 ? '' : 's'} kept`;
  const lines = r.notes.map(n => n.outcome === 'kept' ? `+ Round ${n.round}: ${n.what}`
    : n.outcome === 'undone' ? `- Round ${n.round} undone: ${n.what}${n.why ? ` (${n.why})` : ''}`
      : `  Round ${n.round}: no change${n.why ? ` (${n.why})` : ''}`);
  const suite = r.suite ? `\n\n${r.suite} test case${r.suite === 1 ? '' : 's'} from the kept rounds passed at the end.` : '';
  const undo = r.kept ? '\n\nEach kept round is its own step in Edit > Undo.' : '';
  const saved = folder ? `\n\nEach kept round was saved, with a report, in:\n${folder}\nOpen any round and start a new run from it to try another way.` : '';
  return `${head} ${count}${c.tryAfter ? '' : ' (the program was not tried between rounds)'}.\n\n${lines.join('\n')}${suite}${undo}${saved}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The report of a run as an HTML page: the goal, the settings, and each round with the form's picture after it. */
export function reportHtml(o: { project: string; goal: string; started: string; from?: string; settings: string; notes: readonly RoundNote[];
  pictures: ReadonlyMap<number, string>; files: ReadonlyMap<number, string> }): string {
  const pic = (n: number) => (o.pictures.get(n) ? `<img src="${esc(o.pictures.get(n)!)}" alt="The form after round ${n}">` : '');
  const file = (n: number) => (o.files.get(n) ? ` <span class="file">${esc(o.files.get(n)!)}</span>` : '');
  const rounds = o.notes.map(n => `<section class="${n.outcome}"><h2>Round ${n.round}: ${n.outcome === 'kept' ? 'kept' : n.outcome === 'undone' ? 'undone' : 'no change'}${n.outcome === 'kept' ? file(n.round) : ''}</h2>`
    + `${n.item ? `<p class="item">Plan step: ${esc(n.item)}</p>` : ''}${n.what ? `<p>${esc(n.what)}</p>` : ''}${n.why ? `<p class="why">${esc(n.why)}</p>` : ''}`
    + `${n.outcome === 'kept' ? pic(n.round) : ''}</section>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(o.project)}: Improve the Program</title>
<style>body{font:14px/1.45 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#222}
h1{font-size:20px}h2{font-size:16px;margin:0 0 6px}section{border-left:4px solid #999;padding:6px 12px;margin:14px 0;background:#fafafa}
section.kept{border-color:#2a8a3a}section.undone{border-color:#c0392b}.item{color:#555}.why{color:#c0392b}.file{font-weight:normal;color:#777;font-size:13px}
img{max-width:100%;border:1px solid #ccc;margin-top:6px}.meta{color:#555}</style></head><body>
<h1>${esc(o.project)}: Improve the Program</h1>
<p class="meta">Started ${esc(o.started)}${o.from ? `, from ${esc(o.from)}` : ''}. ${esc(o.settings)}</p>
<p><b>Goal:</b> ${esc(o.goal)}</p>
<section><h2>Before the run${file(0)}</h2>${pic(0)}</section>
${rounds}
</body></html>
`;
}

/** The choices of last time (this session). */
let last: Omit<ImproveChoices, 'formId'> | null = null;

/**
 * The start dialog: the goal (or one to start from), rounds, time limit, the form, the plan, attempts per round, the try,
 * the snapshots (`saved`: the project has a file, so there is a folder for them) and the Effort.
 */
export async function improveDialog(doc: Document, forms: readonly { id: string; name: string }[], startFormId: string, saved = true): Promise<ImproveChoices | null> {
  const c = last ?? { goal: '', rounds: DEFAULT_ROUNDS, tryAfter: true, effort: 'normal' as EffortLevel, plan: true, forks: 1, minutes: 0, snapshots: true,
    planSize: 'small' as PlanSize, untilPlanDone: false };
  const example = h('select', {}, h('option', { value: '' }, '(write your own)'), ...GOALS.map((g, i) => h('option', { value: String(i) }, g.label)));
  const goal = h('textarea', { class: 'ai-prompt aiimp-goal', rows: '4', 'data-autofocus': '', placeholder: GOALS[0].text });
  goal.value = c.goal;
  example.addEventListener('change', () => { const g = example.value === '' ? undefined : GOALS[Number(example.value)]; if (g) { goal.value = g.text; goal.focus(); } });
  // Enter is a line break (the dialog would press Start); Ctrl+Enter presses Start
  goal.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const a = goal.selectionStart ?? goal.value.length, b = goal.selectionEnd ?? a;
    goal.value = `${goal.value.slice(0, a)}\n${goal.value.slice(b)}`;
    goal.selectionStart = goal.selectionEnd = a + 1;
  });
  const rounds = h('input', { type: 'number', min: String(MIN_ROUNDS), max: String(MAX_ROUNDS), step: '1', value: String(c.rounds), 'aria-label': 'Rounds', class: 'aiimp-num' });
  const minutes = h('input', { type: 'number', min: '0', max: '1440', step: '5', value: String(c.minutes), 'aria-label': 'Time limit in minutes', class: 'aiimp-num' });
  const form = h('select', { 'aria-label': 'Form' }, ...forms.map(f => h('option', { value: f.id }, f.name)));
  form.value = startFormId;
  const forks = h('select', { 'aria-label': 'Attempts per round' }, ...[1, 2, 3].map(n => h('option', { value: String(n) }, n === 1 ? '1 (no forks)' : `${n}, keep the best`)));
  forks.value = String(c.forks);
  const plan = check('Plan the steps first, each with a test case, and look at the program again now and then to plan anew', c.plan);
  const planSize = h('select', { 'aria-label': 'Plan size' }, ...PLAN_SIZES.map(id => h('option', { value: id }, PLAN_SIZE_INFO[id].label)));
  planSize.value = c.planSize ?? 'small';
  const planNote = h('span', { class: 'aiimp-note' });
  const untilDone = check('Keep going until the plan is done (Rounds is then the most)', !!c.untilPlanDone);
  const planState = () => {
    planNote.textContent = PLAN_SIZE_INFO[planSize.value as PlanSize].hint;
    planSize.disabled = untilDone.input.disabled = !plan.input.checked;
  };
  planSize.addEventListener('change', planState);
  plan.input.addEventListener('change', planState);
  planState();
  const tryIt = check(`Try the program after each round with the test cases of all kept rounds; let the AI fix what fails (up to ${FIX_ROUNDS} fixes), else undo the round`, c.tryAfter);
  const snaps = check(saved ? 'Save the project after each kept round, with a report (in an Improve folder next to the project)' : 'Save the project after each kept round (save the project first)', saved && c.snapshots);
  snaps.input.disabled = !saved;
  const effort = h('select', { 'aria-label': 'Effort' }, ...EFFORT_LEVELS.map(id => h('option', { value: id }, EFFORT_LABELS[id])));
  effort.value = c.effort;
  const effortNote = h('span', { class: 'aiimp-note' }, EFFORT_HINTS[c.effort]);
  effort.addEventListener('change', () => { effortNote.textContent = EFFORT_HINTS[effort.value as EffortLevel]; });
  const row = (label: string, ...kids: (Node | string)[]) => h('div', { class: 'aiimp-row' }, h('label', { class: 'aiimp-key' }, label), ...kids);
  const content = h('div', { class: 'aiimp' },
    row('Start from:', example),
    h('div', {}, 'What should the rounds work toward?'), goal,
    row('Rounds:', rounds, h('span', { class: 'aiimp-note' }, `up to ${MAX_ROUNDS}`), h('label', { class: 'aiimp-gap' }, 'Time limit:'), minutes, h('span', { class: 'aiimp-note' }, 'minutes (0: none)')),
    ...(forms.length > 1 ? [row('Form:', form)] : []),
    row('Attempts:', forks, h('span', { class: 'aiimp-note' }, 'per round: the best that passes is kept')),
    row('Effort:', effort, effortNote),
    plan.el, row('Plan size:', planSize, planNote), untilDone.el, tryIt.el, snaps.el,
    h('div', { class: 'aiimp-note' }, 'The run applies each improvement without a preview, and needs no clicks until it ends. Cancel in any of its dialogs stops it; '
      + 'what was kept stays, and Edit > Undo takes it back one round at a time.'));
  for (;;) {
    const v = await showDialog98(doc, { title: 'Improve the Program', content,
      buttons: [{ label: 'Start', value: 'ok', default: true }, { label: 'Cancel', value: 'cancel', cancel: true }] });
    const n = Math.round(Number(rounds.value)), m = Math.round(Number(minutes.value));
    const chosen: ImproveChoices = { goal: goal.value, rounds: Number.isFinite(n) ? Math.min(MAX_ROUNDS, Math.max(MIN_ROUNDS, n)) : DEFAULT_ROUNDS,
      formId: form.value || startFormId, tryAfter: tryIt.input.checked, effort: effort.value as EffortLevel, plan: plan.input.checked,
      forks: Number(forks.value) || 1, minutes: Number.isFinite(m) ? Math.min(1440, Math.max(0, m)) : 0, snapshots: saved && snaps.input.checked,
      planSize: planSize.value as PlanSize, untilPlanDone: untilDone.input.checked };
    last = { goal: chosen.goal, rounds: chosen.rounds, tryAfter: chosen.tryAfter, effort: chosen.effort, plan: chosen.plan, forks: chosen.forks,
      minutes: chosen.minutes, snapshots: saved ? chosen.snapshots : last?.snapshots ?? true, planSize: chosen.planSize, untilPlanDone: chosen.untilPlanDone };
    if (v !== 'ok') return null;
    if (chosen.goal.trim()) return chosen;
    await messageBox98(doc, { prompt: 'Say what the rounds should work toward, or pick a goal to start from.', title: 'Improve the Program', buttons: 48 });
  }
}

/** AI > Improve the Program: the dialog, then the run on the open project (design mode, one at a time). */
export function improveWithAi(ide: IdeState, backend: Backend, doc: Document = document): Promise<void> {
  if (ide.mode !== 'design') return Promise.resolve();
  return exclusive(ide, async () => {
    const project = ide.project;
    if (!project.forms.length) { await messageBox98(doc, { prompt: 'The project has no form to improve.', title: 'Improve the Program', buttons: 48 }); return; }
    const view = ide.activeView;
    const current = view.kind === 'designer' ? view.formId : view.kind === 'code' ? view.itemId : '';
    const startForm = project.forms.find(f => f.id === current) ?? project.forms.find(f => f.name.toLowerCase() === project.startupForm.toLowerCase()) ?? project.forms[0];
    const choices = await improveDialog(doc, project.forms, startForm.id, !!ide.filePath);
    if (!choices || ide.project !== project) return;
    const stored = await settingsOrSetup(ide, backend, doc);
    if (!stored) return;
    const contextTokens = await liveContextTokens(backend, stored);
    const settings: AiSettings = withEffort({ ...stored, ...(contextTokens ? { contextTokens } : {}) }, choices.effort);
    await runImprove(ide, backend, settings, doc, choices);
  });
}

/** "5 rounds", or "until the plan is done (at most 100 rounds)". */
export const roundsText = (c: Pick<ImproveChoices, 'rounds' | 'plan' | 'untilPlanDone'>): string =>
  (c.plan && c.untilPlanDone ? `until the plan is done (at most ${c.rounds} rounds)` : `${c.rounds} round${c.rounds === 1 ? '' : 's'}`);

const pad = (n: number) => String(n).padStart(2, '0');
/** "2026-12-06 1405": the time a run started, for its folder and report. */
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
type RunFolder = { improve: string; run: string; sep: string };

/** The folder a run saves its rounds in, next to the project file: <dir>\Improve\<file name> <time>. Null for an unsaved project. */
export function runFolder(filePath: string | null, name: string, at: Date): RunFolder | null {
  if (!filePath) return null;
  const sep = filePath.includes('\\') ? '\\' : '/';
  const cut = filePath.lastIndexOf(sep);
  const dir = cut >= 0 ? filePath.slice(0, cut) : '.';
  const base = filePath.slice(cut + 1).replace(/\.vbb$/i, '') || name;
  const safe = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'Project';
  const improve = `${dir}${sep}Improve`;
  return { improve, run: `${improve}${sep}${safe} ${stamp(at)}`, sep };
}

async function createRunFolder(backend: Backend, folder: RunFolder): Promise<RunFolder> {
  // Browser project files use localStorage with implicit folders, shared by tabs on the same origin.
  if (backend.kind === 'browser') return { ...folder, run: `${folder.run} ${newId()}` };
  try { await backend.fsMkDir(folder.improve); }
  catch (e) { if (!(await backend.fsStat(folder.improve))?.isDir) throw e; }
  for (let n = 1; ; n++) {
    const run = n === 1 ? folder.run : `${folder.run} (${n})`;
    try {
      await backend.fsMkDir(run);
      return { ...folder, run };
    } catch (e) {
      // Only a successful mkdir claims a run folder, even when another app instance wins the race.
      if (!(await backend.fsStat(run))) throw e;
    }
  }
}

/** A copy of `p` with form `formId` as an attempt proposes it (its form and code). */
function withProposal(p: Project, formId: string, x: FormProposal): Project | null {
  if (!x.proposed) return null;
  const q = structuredClone(p);
  const i = q.forms.findIndex(f => f.id === formId);
  if (i < 0) return null;
  q.forms[i] = { ...structuredClone(x.proposed), code: x.parsed.code ?? q.forms[i].code };
  return q;
}

/** What a game probe says went wrong (null: it played). `before`: the sprites it showed before the round. */
export function gameProblem(r: ProbeResult | null, before: number | null): string | null {
  if (!r) return null;
  if (r.startError) return `the game stopped when it started: ${r.startError}`;
  const bad = r.actions.find(a => a.error);
  if (bad) return `the game stopped with ${bad.error} (${bad.what.toLowerCase()})`;
  if (before && !r.spriteCount) return `the game shows no ${r.is3d ? 'objects' : 'sprites'} any more`;
  return null;
}

/**
 * The run with its dialogs: progress dialogs with the log between the AI's own window and the try's. `o.suite`: test cases
 * the run starts with; `o.title`: the title of the message box at the end.
 */
export async function runImprove(ide: IdeState, backend: Backend, settings: AiSettings, doc: Document, c: ImproveChoices,
  o: { suite?: readonly PlanTest[]; title?: string; /** No closing message box: the summary is returned (the AI Wizard). */ quiet?: boolean } = {}): Promise<ImproveResult & { summary: string }> {
  const t0 = Date.now();
  const deadline = c.minutes > 0 ? t0 + c.minutes * 60_000 : Infinity;
  const timeLimit = deadline === Infinity ? undefined : new AbortController();
  const signal = timeLimit?.signal;
  // A provider can finish after the deadline while the timer callback is still queued.
  const deadlineReached = () => {
    if (Date.now() >= deadline) timeLimit?.abort();
    return signal?.aborted ?? false;
  };
  const started = new Date();
  const log: string[] = [];
  const say = (text: string) => { log.push(`${clock(Date.now() - t0)}  ${text}`); };
  const project = ide.project;
  const info = `Goal: ${short(c.goal.trim().split('\n')[0], 80)}  ·  AI: ${settings.model || '(no model)'}  ·  Thinking: ${THINKING_LABELS[settings.thinking] ?? settings.thinking}`
    + `  ·  ${roundsText(c)}${c.minutes ? ` or ${c.minutes} min` : ''}${c.forks > 1 ? `  ·  ${c.forks} attempts a round` : ''}`;
  const settingsText = `${roundsText(c)}${c.minutes ? `, at most ${c.minutes} minutes` : ''}, ${settings.model}, Effort ${EFFORT_LABELS[settings.effort ?? 'normal']}`
    + `${c.plan ? `, planned with test cases (${sizeInfo(c).label.toLowerCase()} plan)` : ''}${c.forks > 1 ? `, ${c.forks} attempts a round` : ''}${c.tryAfter ? ', tried after each round' : ''}.`;
  sessionLog.write('Improve the Program', `${settingsText}\n${c.goal.trim()}`);
  const game = () => gameFormOf(ide.project, c.formId);
  /** Runs `task` in a progress dialog with the run's log; 'cancel' when its Cancel was pressed. */
  const phase = async <T>(title: string, now: string, task: (signal: AbortSignal, step: (t: string) => void) => Promise<T>): Promise<T | 'cancel'> => {
    if (deadlineReached()) return 'cancel';
    const hold = progressDialog(doc, title, info, log, t0);
    const stop = new AbortController();
    void hold.result.then(r => { if (r === 'cancel') stop.abort(); });
    const detach = onAiAbort(signal, () => stop.abort());
    hold.step(now);
    try {
      const out = await task(stop.signal, hold.step);
      return hold.cancelled() ? 'cancel' : out;
    } finally { detach(); hold.close(); }
  };

  // the folder for the rounds and the report
  let saveProblem = '';
  const saveFailed = (what: string, e: unknown): void => {
    const detail = (e instanceof Error ? e.message : String(e)).replace(/^\d+\|/, '');
    const message = `${what}: ${detail}`;
    saveProblem ||= message;
    say(message);
  };
  const base = c.snapshots ? runFolder(ide.filePath, project.name, started) : null;
  const folder = base ? await createRunFolder(backend, base).catch(e => {
    saveFailed('Could not create an improvement snapshot folder', e);
    return null;
  }) : null;
  let savedAnything = false;
  const write = async (name: string, text: string) => {
    if (!folder) return;
    await backend.writeTextFile(`${folder.run}${folder.sep}${name}`, text);
    savedAnything = true;
  };
  const from = ide.filePath && /[\\/]Improve[\\/]/.test(ide.filePath) ? ide.filePath.split(/[\\/]/).slice(-2).join('/') : undefined;
  const pictures = new Map<number, string>(), files = new Map<number, string>();
  let lastNotes: readonly RoundNote[] = [];
  const writeReport = async () => {
    if (!folder) return;
    const html = reportHtml({ project: project.name, goal: c.goal.trim(), started: stamp(started), from, settings: settingsText, notes: lastNotes, pictures, files });
    await write('report.html', html);
  };
  let sprites: number | null = null;

  const steps: ImproveSteps = {
    plan: async (prompt, review) => {
      const hold = progressDialog(doc, review ? 'Reviewing the program...' : 'Planning the improvements...', info, log, t0);
      hold.step(`asking ${settings.model || 'the AI'} for a plan`);
      try {
        const first = (() => { try { return buildFormRequest(ide.project, c.formId, prompt, { contextTokens: settings.contextTokens }); } catch { return null; } })();
        if (!first) return null;
        let messages: ChatMessage[] = [{ role: 'system', content: planSystem(c.planSize) }, first[first.length - 1]];
        // a review looks at the form as it is now
        const form = ide.project.forms.find(f => f.id === c.formId);
        if (review && form && picturesOn(settings)) {
          const url = await formPictures.render(form).catch(() => null);
          if (url) messages = [messages[0], { role: 'user', content: [{ type: 'text', text: `${messages[1].content as string}
The form now:` }, { type: 'image_url', image_url: { url } }] }];
        }
        if (hold.cancelled() || deadlineReached()) return 'cancel';
        return await runJsonConversation({ ide, backend, settings, doc, hold, signal, deadlineReached }, messages, reply => parseImprovePlan(reply, sizeInfo(c).maxItems),
          review ? `Reviewing the program with ${settings.model}...` : `Planning the improvements with ${settings.model}...`);
      } finally { hold.close(); }
    },
    propose: async (prompt, round, attempt) => {
      const hold = progressDialog(doc, `Improving: round ${round}${c.plan && c.untilPlanDone ? '' : ` of ${c.rounds}`}${c.forks > 1 ? `, attempt ${attempt} of ${c.forks}` : ''}...`, info, log, t0);
      hold.step(`asking ${settings.model || 'the AI'} for an improvement`);
      const first = (() => { try { return buildFormRequest(ide.project, c.formId, prompt, { contextTokens: settings.contextTokens }); } catch { return null; } })();
      if (!first) { hold.close(); return null; }
      const auto: { outcome?: 'applied' | 'cancel' | 'error' | 'not understood'; message?: string } = {};
      let got: FormProposal | null = null;
      try {
        await runFormConversation({ ide, backend, settings, doc, hold, signal, deadlineReached }, { first, itemId: c.formId, auto, propose: p => { got = p; },
          waitLabel: `Round ${round}${c.forks > 1 ? `, attempt ${attempt}` : ''}: asking ${settings.model || 'the AI'} for an improvement...` });
      } finally { hold.close(); }
      if (hold.cancelled() || auto.outcome === 'cancel') return 'cancel';
      if (auto.outcome === 'error') say(`The AI could not answer: ${auto.message ?? 'an error'}`);
      const p = got as FormProposal | null;
      return p ? { what: p.what, problems: p.problems.length, data: p } : null;
    },
    evaluate: (cand, tests, attempt) => phase(`Trying attempt ${attempt} on a copy...`, 'starting the program', async (signal, step) => {
      const q = withProposal(ide.project, c.formId, cand.data as FormProposal);
      if (!q) return { ok: false, passed: 0, why: 'the proposed form could not be made' };
      const t = await tryProgram(q, backend, doc, { signal, onStep: step });
      if (deadlineReached() || t.kind === 'cancel') return 'cancel' as const;
      if (t.kind === 'error') return { ok: false, passed: 0, why: `${t.fix.error.compile ? 'compile error' : `run-time error ${t.fix.error.number}`} (${t.fix.error.description}) ${t.where}` };
      let passed = 0;
      if (tests.length && t.kind === 'ok') {
        const r = await runPlanTests(q, backend, doc, tests, { signal, onStep: step });
        if (deadlineReached() || r.kind === 'cancel') return 'cancel' as const;
        if (r.kind === 'fail') return { ok: false, passed: r.passed, why: `the test "${r.test.name}" fails: ${r.got}` };
        if (r.kind === 'error') return { ok: false, passed: 0, why: `${r.fix.error.description} ${r.where}` };
        if (r.kind === 'pass') passed = r.passed;
      }
      const g = gameFormOf(q, c.formId);
      if (g) {
        step('playing the game');
        const probe = await probeGame(q, backend, doc, 'click', { formName: g.name, signal }).catch(() => null);
        const bad = gameProblem(probe, sprites);
        if (bad) return { ok: false, passed, why: bad };
      }
      return { ok: true, passed };
    }).then(r => (r === 'cancel' ? 'cancel' : r)),
    judge: async (cands, item) => {
      const hold = holdDialog(doc, `Comparing ${cands.length} attempts with ${settings.model}...`);
      const stop = new AbortController();
      const cancelled = new Promise<null>(resolve => {
        stop.signal.addEventListener('abort', () => resolve(null), { once: true });
      });
      void hold.result.then(result => { if (result === 'cancel') stop.abort(); });
      const detach = onAiAbort(signal, () => stop.abort());
      try {
        const parts: ContentPart[] = [{ type: 'text', text: [
          `The goal of an improvement run on a VB6 program: ${c.goal.trim()}`,
          ...(item ? [`This round's step: ${item.title}`] : []),
          `${cands.length} attempts made this round, and all of them run and pass their tests. Which one serves the goal and the step best?`,
          'Judge what the user will see and use, and simple, clear code. Answer with only: BEST: <number>',
        ].join('\n') }];
        for (const [i, k] of cands.entries()) {
          const x = k.data as FormProposal;
          parts.push({ type: 'text', text: `\nAttempt ${i + 1}: ${k.what}\nChanges: ${describeOps(x.parsed).slice(0, 15).join('; ') || '(code only)'}\nCode:\n${short(x.parsed.code ?? '(unchanged)', 2500)}` });
          if (x.proposed && picturesOn(settings)) {
            const url = await Promise.race([formPictures.render(x.proposed).catch(() => null), cancelled]);
            if (url) parts.push({ type: 'text', text: `The form of attempt ${i + 1}:` }, { type: 'image_url', image_url: { url } });
          }
          if (hold.cancelled() || stop.signal.aborted) return 'cancel';
        }
        if (deadlineReached()) return 'cancel';
        const reply = await Promise.race([
          backend.aiChat(settings.baseUrl, settings.apiKey, settings.model, [{ role: 'user', content: parts }], settings.thinking === 'server' ? undefined : settings.thinking,
            { maxTokens: Math.min(settings.maxTokens ?? 8192, 16384), signal: stop.signal }),
          cancelled,
        ]);
        if (reply === null || hold.cancelled()) return 'cancel';
        const m = /BEST\s*:?\s*(\d+)/i.exec(stripThinking(reply)) ?? /\b(\d)\b/.exec(stripThinking(reply));
        const n = m ? Number(m[1]) - 1 : 0;
        return n >= 0 && n < cands.length ? n : 0;
      } catch { return hold.cancelled() || stop.signal.aborted ? 'cancel' : 0; } finally { detach(); hold.close(); }
    },
    apply: (cand, round) => { ide.stack.execute(formOpsToCommand(ide.project, c.formId, (cand.data as FormProposal).parsed, `Improve round ${round}`)); },
    check: (tests, request, dropped) => runAndFix(ide, backend, settings, doc, { rounds: FIX_ROUNDS, tests, request, onDropped: dropped, signal, deadlineReached }),
    game: async () => {
      const g = game();
      if (!g) return null;
      const r = await phase('Playing the game...', 'playing the game with the mouse', (signal, step) => probeGame(ide.project, backend, doc, 'click', { formName: g.name, signal,
        onStep: what => step(`playing the game: ${what[0].toLowerCase()}${what.slice(1)}`) }).catch(() => null));
      if (r === 'cancel') return 'cancel';
      const bad = gameProblem(r, sprites);
      if (!bad && r) sprites = r.spriteCount;
      return bad;
    },
    snapshot: async (round, notes) => {
      lastNotes = [...notes];
      if (round === 0 && !deadlineReached() && game()) {
        // the sprites the game shows before the run: a round after which it shows none has broken it
        const r = await probeGame(ide.project, backend, doc, 'click', { formName: game()!.name, signal }).catch(() => null);
        sprites = r?.spriteCount ?? null;
      }
      if (!folder) return;
      const form = ide.project.forms.find(f => f.id === c.formId);
      if (form) { const url = await formPictures.render(form).catch(() => null); if (url) pictures.set(round, url); }
      const name = `round-${pad(round)}.vbb`;
      try { await write(name, serializeProject(ide.project)); files.set(round, name); }
      catch (e) { saveFailed(`Could not save ${name}`, e); }
      await writeReport().catch(() => {});   // the final write retries the report and records any failure
    },
    now: () => Date.now(),
  };
  const timer = timeLimit && setTimeout(() => timeLimit.abort(), Math.max(0, deadline - Date.now()));
  let r: ImproveResult;
  try { r = await improveLoop(ide, c, steps, { log: say, suite: o.suite, deadlineReached }); }
  finally { clearTimeout(timer); }
  lastNotes = r.notes;
  await writeReport().catch(e => saveFailed('Could not save report.html', e));
  await write('log.txt', `${settingsText}\nGoal: ${c.goal.trim()}\n\n${log.join('\n')}\n`).catch(e => saveFailed('Could not save log.txt', e));
  const partial = saveProblem && folder && savedAnything ? `\nSome files were saved in:\n${folder.run}` : '';
  const summary = improveSummary(r, c, saveProblem ? null : folder?.run) + (saveProblem ? `\n\n${saveProblem}${partial}` : '');
  sessionLog.write('Improve the Program', `${summary}\n\n${log.join('\n')}`);
  if (!o.quiet) await messageBox98(doc, { prompt: summary, title: o.title ?? 'Improve the Program', buttons: r.ended === 'done' ? 64 : 48 });
  return { ...r, summary };
}
