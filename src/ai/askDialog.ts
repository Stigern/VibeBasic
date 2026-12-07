// AI > Ask AI...: prompt dialog, waiting dialog (cancelable), then code mode or form mode with a preview.
// Nothing is applied unless the reply was understood and the user pressed OK in the preview.
import { gameProblems } from './gameCheck';
import { soundProblems } from './soundCheck';
import { SOUND_INSTRUCTION } from './soundNotes';
import { SPRITE_INSTRUCTION } from './spriteNotes';
import type { Backend } from '../backend/backend';
import { showOptions } from '../ide/optionsDialog';
import type { CodeWindow } from '../ide/codeWindow';
import type { IdeState } from '../ide/ideState';
import type { FormDef, Project } from '../model/types';
import { listProcedures } from '../model/procedures';
import { type DialogButton, messageBox98, messageContent, showDialog98 } from '../ui98/dialogs';
import { h } from '../ui98/dom';
import { createAiAnimation } from './aiAnimation';
import { thinkingOnly } from './clean';
import { type CodeSelection, applyCodeProposal, extractCode, skippedProblem } from './codeMode';
import { buildCodeRequest, buildFixRequest, buildFormRequest, type FixError } from './context';
import { earlierAttempts, earlierAttemptsText, rememberAnswer, rewriteText } from './askMemory';
import { debugText } from './debugMode';
import { findProbe, probeFollowUp, runProbe, splitExprs, type Probe } from './debugProbe';
import { parseSteps } from './inputSteps';
import { runOutcome, runReport, runReportText, runShowsSomething, runSummary, type RunReport } from './runReport';
import { newProblems, playComplaint, playGame, playNote, type PlayResult } from './gamePlay';
import { gameFormOf, probeGame, probeOutcome, probeText, wantsProbe, type ProbeResult } from './gameProbe';
import { detectServer, isVisionError, liveContextTokens, withDetected } from './detect';
import { effortFor, retryEffort } from './effort';
import { learnedOutputLimit, learnOutputLimit, outputLimits, retryOutputLimit } from './outputLimit';
import { renderFormImage } from './formImage';
import { fitText, layoutProblems, snapNearMisses } from './layoutCheck';
import { LoopWatch } from './loopDetect';
import { addAiLogEntry, newAiRequestId, describeRequest, finishAiLogEntry, type AiLogEntry, type AiLogMode } from './aiLog';
import { isProse, questionMode, showAnswer } from './answerDialog';
import { FORM_CHANGES_ONLY, FORM_RESPONSE_FORMAT, FORM_STRUCTURED_OUTPUTS, NOT_UNDERSTOOD, applyFormOpsToClone, describeOps, formOpsToCommand, growForOverflow, formOpsText, joinFormOps, parseFormOps, resendsWholeAnswer, type ParsedFormOps } from './formMode';
import { type PreviewResult, showCodePreview, showFormPreview } from './previewDialogs';
import { type AiSettings, loadAiSettings } from './settings';
import { AI_CUT_OFF, AI_EMPTY_ANSWER, type AiChatOptions, type AiUsage, type AiResponseMetadata } from './sse';
import { classifyAiError } from './errors';
import { StreamLog } from './streamLog';
import { type ChatMessage, type ContentPart, contentChars, contentText } from './types';
import { autoFixEventNames, isSyntaxProblem, validateCode } from './validate';
import { showRequestDialog, requestInstructions, type AskRequest } from './requestDialog';
import { stripThinking } from './clean';
import { effortProfile, isReviewOk, REVIEW_LAYOUT_CHECKED, REVIEW_LAYOUT_LINE, REVIEW_REQUEST, withEffort, type EffortLevel } from './effortLevels';
import { buildPlanRequest, parsePlan, withPlan, type WizardPlan } from './wizardPlan';
import { hostKind, hostLabel, pingOnce, statsPanel, StreamStats, type WaitInfo } from './waitStats';
import { planSteps, StepList } from './waitSteps';
import { asks3dGame, namesSprite } from './context';
import { answerProgress, workKind, type AnswerProgress } from './progress';
import { sessionLog } from '../ide/sessionLog';

const VB_EXCLAMATION = 48;
const TITLE = 'VibeBasic';

const warn = (doc: Document, prompt: string) => messageBox98(doc, { prompt, title: TITLE, buttons: VB_EXCLAMATION });

/** "The AI answer could not be understood." with OK and Details... (the whole reply in a read-only box). */
export async function showNotUnderstood(doc: Document, raw: string): Promise<void> {
  for (;;) {
    const v = await showDialog98(doc, {
      title: TITLE, content: h('div', { class: 'dlg98-text' }, NOT_UNDERSTOOD),
      buttons: [{ label: 'OK', value: 'ok', default: true, cancel: true }, { label: 'Details...', value: 'details' }],
    });
    if (v !== 'details') return;
    const box = h('textarea', { class: 'ai-details', readOnly: true, rows: '14', cols: '70', style: 'font:12px "Courier New",monospace', 'data-autofocus': '' });
    box.value = raw;
    await showDialog98(doc, { title: 'AI Answer', content: box, buttons: [{ label: 'OK', value: 'ok', default: true, cancel: true }] });
  }
}

/** "3,210 prompt tokens (2,900 cached) · 41 s"; only "41 s" when the server sent no token counts. */
export function formatMetrics(usage: AiUsage | undefined, ms: number): string {
  const secs = `${Math.round(ms / 1000)} s`;
  if (!usage) return secs;
  const n = (v: number) => v.toLocaleString('en-US');
  return `${n(usage.promptTokens)} prompt tokens${usage.cachedTokens === undefined ? '' : ` (${n(usage.cachedTokens)} cached)`} · ${secs}`;
}

type Waited = { kind: 'reply'; text: string; metrics: string } | { kind: 'error'; message: string } | { kind: 'cancel' };

/**
 * Waiting dialog with a 1998-style animation (thinking or writing), a back-and-forth progress bar and a box that shows the reply as it streams in.
 * Cancel closes it and aborts the request (`signal`); a reply arriving afterwards is discarded.
 * A reply carries the measurement line (token counts from the server, and the time taken).
 */
type Start = (o: AiChatOptions, ui: StartUi) => Promise<string>;
/** `wrapUp`: aborted when the user pressed Wrap up (the request in flight stops and a short, complete answer is asked for). */
interface StartUi { setLabel(text: string): void; wrapUp?: AbortSignal;
  /** One of Best of N's other answers: it streams nowhere, so it marks nothing in the streamed text. */ quiet?: boolean }
/** The waiting dialog's label once Wrap up was pressed, and the line in the streamed text before the new answer. */
export const WRAP_UP_LABEL = 'Wrapping up: asking for a short, complete answer...';
const WRAP_UP_SEPARATOR = '--- Wrap up: a short, complete answer ---';
/** The same wrap-up, automatic, when a request ended with thinking and no answer (the label, and the line in the streamed text). */
export const NO_ANSWER_LABEL = 'The AI thought but gave no answer; asking for a short, complete answer...';
const NO_ANSWER_SEPARATOR = '--- No answer after the thinking: a short, complete answer ---';
/** The same, when a request thought past its thinking budget (or the output budget) without answering. */
export const THOUGHT_LONG_LABEL = 'The AI thought for long without answering; asking it to answer from where its thinking ended...';
const THOUGHT_LONG_SEPARATOR = '--- Thinking budget used up: answering from where the thinking ended ---';
/**
 * The most a request may think before it is stopped, in tokens, by Thinking level (unsent levels: the server default). Live
 * 2026-12-05: a fix round at xhigh thought 496,631 tokens in 17 minutes, round and round, and never answered; the good
 * answers of that run thought 20-80k.
 */
export const THINKING_BUDGETS: Readonly<Record<string, number>> = { none: 4000, minimal: 6000, low: 16000, medium: 32000, high: 56000, xhigh: 96000 };
export const DEFAULT_THINKING_BUDGET = 64000;
/** Characters per token, to count the thinking as it streams (2.17 MB of that run's thinking was 496,631 tokens). */
export const CHARS_PER_TOKEN = 4;
/** The thinking budget of a request: by level, and at most 3/4 of its output cap, so that it stops before the server cuts it off. */
export function thinkingBudget(level: string | undefined, maxTokens: number | undefined): number {
  const byLevel = (level !== undefined && THINKING_BUDGETS[level]) || DEFAULT_THINKING_BUDGET;
  return maxTokens ? Math.min(byLevel, Math.max(1000, Math.floor(maxTokens * 0.75))) : byLevel;
}
/** How much of the end of the thinking goes back with the request to answer from there. */
export const THINKING_KEEP = 6000;
export const CONTINUE_THINKING = 'You have already thought about this for a long time, and you were stopped before you answered. The end of your '
  + 'thinking is below. Do not start over or go through it again: take the best conclusion it reached, decide, and give your '
  + 'complete answer now, in exactly the format asked for.';
/** The conversation for the request after a thinking budget was used up: the end of the thinking, and the request to answer from there. */
export function continueMessages(messages: ChatMessage[], reasoning: string): ChatMessage[] {
  const text = reasoning.trim();
  if (!text) return [...messages, { role: 'user', content: WRAP_UP_NOW }];
  const tail = text.length > THINKING_KEEP ? `[...]\n${text.slice(-THINKING_KEEP)}` : text;
  return [...messages, { role: 'user', content: `${CONTINUE_THINKING}\n\nThe end of your thinking:\n"""\n${tail}\n"""` }];
}
/** The request after Wrap up while the AI was still thinking (no answer text yet). */
export const WRAP_UP_NOW = 'Stop deliberating and answer now: give your best complete answer at once, as short as it can be, in exactly the format asked for.';
/** The request after Wrap up once the answer had started (it follows the unfinished answer). */
export const WRAP_UP_ANSWER = 'That answer was taking too long and is not finished. Write the complete answer again now, as short as it can be: '
  + 'in exactly the same format, only what the request needs, no empty, repeated or numbered filler items.';
/** How much of the unfinished answer goes back to the AI with the wrap-up request. */
export const WRAP_UP_KEEP = 8000;

/** The conversation for the wrap-up request: the unfinished answer (its start, when long) and the request to finish briefly. */
export function wrapUpMessages(messages: ChatMessage[], unfinished: string): ChatMessage[] {
  const text = stripThinking(unfinished).trim();
  if (!text) return [...messages, { role: 'user', content: WRAP_UP_NOW }];
  const kept = text.length > WRAP_UP_KEEP ? `${text.slice(0, WRAP_UP_KEEP)}\n[... the rest of the unfinished answer is left out ...]` : text;
  return [...messages, { role: 'assistant', content: kept }, { role: 'user', content: WRAP_UP_ANSWER }];
}
/** A label on one line: the whole text is its tooltip, in case it is cut off. */
const setText = (el: HTMLElement, text: string) => { el.textContent = text; el.title = text; };

/** The parts of an open waiting dialog. */
interface WaitUi {
  content: HTMLElement; labelEl: HTMLElement; anim: ReturnType<typeof createAiAnimation>; panel: ReturnType<typeof statsPanel>;
  box: HTMLElement; timer: ReturnType<typeof setInterval>;
  /** Resolves when the dialog is gone: Cancel (or the close box), or `close`. */
  gone: Promise<void>;
}

/** Links a caller's cancellation to an active AI operation. */
export function onAiAbort(signal: AbortSignal | undefined, cancel: () => void): () => void {
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  return () => signal?.removeEventListener('abort', cancel);
}

/**
 * The waiting dialog of one conversation: a 1998-style animation (thinking or writing) with live numbers beside it, the step
 * list (waitSteps.ts), a label for what happens now, a back-and-forth progress bar and a box that shows the reply as it
 * streams in. It stays open from one round to the next (the probe, check-and-fix, the run of the change, the review), so the
 * steps tick off in one place; `close` takes it away before the preview or any other dialog.
 * Cancel closes it and aborts the request in flight (`wait` answers 'cancel'); a reply arriving afterwards is discarded.
 * A reply carries the measurement line (token counts from the server, and the time taken).
 */
export class WaitWindow {
  readonly steps = new StepList();
  private ui: WaitUi | null = null;
  private log: StreamLog | null = null;
  private stats = new StreamStats(Date.now());
  private progress: AnswerProgress | null = null;
  private progressAt = -1;
  private ping: number | null | undefined;
  private pinged = false;
  /** Wrap up of the request in flight (none between requests and while VibeBasic works). */
  private wrapUp: AbortController | null = null;

  constructor(readonly doc: Document, private readonly info?: WaitInfo, private readonly signal?: AbortSignal) {}

  get isOpen(): boolean { return this.ui !== null; }

  /** One request to the server, shown in the dialog (opened now if it is not up yet). */
  async wait(model: string, start: Start, log: StreamLog, label = `Waiting for ${model}...`, hold?: Hold | null): Promise<Waited> {
    if (this.signal?.aborted) return { kind: 'cancel' };
    const ui = this.open(log, label, hold);
    const t0 = Date.now();
    // live numbers beside the animation (waitStats.ts): phase, time, speed, tokens, budget, server and ping
    this.stats = new StreamStats(t0);
    this.progressAt = -1;
    ui.anim.setHurry(false);
    this.refresh();
    const ctrl = new AbortController();
    const wrapUp = this.wrapUp = new AbortController();
    this.wrapButton(false);
    let usage: AiUsage | undefined;
    let request: Promise<string>;
    try {
      request = start({ signal: ctrl.signal, onDelta: (kind, text) => { ui.anim.setPhase(kind === 'content' ? 'writing' : 'thinking'); log.add(kind, text); this.stats.add(kind, Date.now()); },
        onUsage: u => { usage = u; this.stats.usage = u; } },
        { setLabel: t => { setText(ui.labelEl, t); }, wrapUp: wrapUp.signal });
    }
    catch (e) { request = Promise.reject(e); }
    const answered = request.then<Waited, Waited>(text => ({ kind: 'reply', text, metrics: formatMetrics(usage, Date.now() - t0) }), e => ({ kind: 'error', message: e instanceof Error ? e.message : String(e) }));
    const detach = onAiAbort(this.signal, () => { ctrl.abort(); this.close(); });
    try {
      const res = await Promise.race([answered, ui.gone.then<Waited>(() => ({ kind: 'cancel' }))]);
      if (res.kind === 'cancel' || this.signal?.aborted) { ctrl.abort(); return { kind: 'cancel' }; }
      return res;
    } finally {
      detach();
      this.wrapUp = null;
      if (this.ui === ui) this.wrapButton(true);
    }
  }

  /**
   * VibeBasic's own work between requests (running the program with the AI's change), in the same dialog: `say` sets the
   * label; Cancel aborts `signal` and answers 'cancel'.
   */
  async task<T>(label: string, work: (signal: AbortSignal, say: (text: string) => void) => Promise<T>, log: StreamLog): Promise<T | 'cancel'> {
    if (this.signal?.aborted) return 'cancel';
    const ui = this.open(log, label);
    ui.panel.update([['Now:', 'VibeBasic is working'], ...(this.info ? [['Server:', `${hostLabel(this.info.baseUrl)} (${hostKind(this.info.baseUrl)})`] as [string, string]] : [])]);
    this.wrapButton(true);
    const stop = new AbortController();
    const done = work(stop.signal, t => { setText(ui.labelEl, t); }).then(v => ({ v }));
    const detach = onAiAbort(this.signal, () => { stop.abort(); this.close(); });
    try {
      const res = await Promise.race([done, ui.gone.then(() => null)]);
      if (res === null || this.signal?.aborted) { stop.abort(); return 'cancel'; }
      return res.v;
    } finally { detach(); }
  }

  /**
   * The end of the work, in the same place and with the same steps: `prompt` with an exclamation icon instead of the animation
   * and the numbers, and `buttons` instead of Wrap up and Cancel. Answers the button's value ('cancel' for Esc and the close box).
   */
  async ask(prompt: string, buttons: DialogButton[], log = new StreamLog()): Promise<string> {
    const ui = this.open(log, '');
    // the work is over: the robot and the bar stop, the message takes the label's place, the buttons replace Wrap up and Cancel
    clearInterval(ui.timer);
    ui.anim.dispose();
    ui.panel.update([['Now:', 'Done'], ...(this.info ? [['Server:', `${hostLabel(this.info.baseUrl)} (${hostKind(this.info.baseUrl)})`] as [string, string]] : [])]);
    ui.content.classList.add('ai-wait-end');
    ui.labelEl.hidden = true;
    ui.content.querySelector<HTMLElement>('.ai-progress')!.style.display = 'none';
    ui.labelEl.before(h('div', { class: 'ai-wait-message' }, messageContent(prompt, 'exclamation')));
    const row = ui.content.closest('.dlg98')?.querySelector('.dlg98-buttons');
    let chosen: (value: string) => void = () => {};
    const picked = new Promise<string>(r => { chosen = r; });
    // not marked default: Enter on a focused one presses it (the dialog's own default is the old Cancel)
    const els = buttons.map(b => h('button', { type: 'button', onclick: () => { chosen(b.value); this.close(); } }, b.label));
    if (row) { for (const old of row.querySelectorAll<HTMLElement>('button')) old.hidden = true; row.append(...els); }
    els[buttons.findIndex(b => b.default)]?.focus();
    // Esc, Enter and the close box press the old Cancel: the dialog goes, which is the cancel button's answer
    return Promise.race([picked, ui.gone.then(() => buttons.find(b => b.cancel)?.value ?? 'cancel')]);
  }

  /** Takes the dialog away (it opens again at the next `wait`). */
  close(): void {
    if (!this.ui) return;
    this.ui.content.closest('.dlg98-overlay')?.dispatchEvent(new Event('dlg98-abort'));
  }

  private open(log: StreamLog, label: string, hold?: Hold | null): WaitUi {
    if (this.ui) {
      setText(this.ui.labelEl, label);
      if (this.log !== log) { this.log?.detach(); this.log = log; log.attach(this.ui.box); }
      return this.ui;
    }
    const doc = this.doc;
    const block = h('div', { style: 'position:absolute;top:1px;bottom:1px;left:0;width:40px;background:#000080' });
    const bar = h('div', { class: 'ai-progress', style: 'position:relative;height:16px;margin-top:8px;overflow:hidden;box-shadow:inset -1px -1px #fff,inset 1px 1px #808080' }, block);
    const box = h('div', {
      class: 'ai-stream', 'aria-readonly': 'true',
      style: 'box-sizing:border-box;flex:1 1 auto;height:92px;min-height:92px;margin-top:8px;padding:2px 4px;overflow-y:auto;background:#fff;color:#000;'
        + 'font:12px/14px "Courier New",monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;'
        + 'box-shadow:inset -1px -1px #fff,inset 1px 1px #808080,inset -2px -2px #dfdfdf,inset 2px 2px #000',
    });
    const anim = createAiAnimation(doc);
    anim.el.style.margin = '0';
    const panel = statsPanel();
    if (!this.pinged) { this.pinged = true; void this.info?.ping?.().then(ms => { this.ping = ms; }, () => {}); }
    const labelEl = h('div', { class: 'ai-wait-label', title: label }, label);
    // the animation is as tall as the numbers beside it
    const top = h('div', { style: 'display:flex;gap:8px;align-items:stretch;margin-bottom:8px;min-width:0' }, panel.el, anim.el);
    // A fixed width (waitSteps.css), so the dialog does not grow with a long label, step or number: the size grip makes it
    // bigger, and the box takes the room it gets (it keeps its place and size for the next request)
    const content = h('div', { class: 'ai-wait' }, top, this.steps.el, labelEl, bar, box);
    this.log = log;
    log.attach(box);
    let pos = 0, dir = 1, ticks = 0;
    const timer = setInterval(() => {
      if (++ticks % 6 === 0 && this.wrapUp) this.refresh();
      const max = Math.max(0, bar.clientWidth - 40);
      pos += dir * 6;
      if (pos >= max) { pos = max; dir = -1; } else if (pos <= 0) { pos = 0; dir = 1; }
      block.style.left = `${pos}px`;
    }, 40);
    // Wrap up: the request in flight stops and a short, complete answer is asked for, in this same dialog (once per request).
    // Cancel stays the focused button, so Enter cancels as before and never wraps up by accident.
    const wrapButton = { label: 'Wrap up', value: 'wrapup', action: (b: HTMLButtonElement) => {
      if (!this.wrapUp) return;
      b.disabled = true; (b.nextElementSibling as HTMLElement | null)?.focus(); anim.setHurry(true); this.wrapUp.abort();
    } };
    const gone = showDialog98(doc, { title: TITLE, content, buttons: [wrapButton, { label: 'Cancel', value: 'cancel', cancel: true, default: true }], resizable: true, placeKey: 'ai-wait' })
      .then(() => {
        clearInterval(timer); anim.dispose(); log.detach();
        if (this.ui?.content === content) { this.ui = null; this.log = null; }
      });
    const ui: WaitUi = { content, labelEl, anim, panel, box, timer, gone };
    this.ui = ui;
    this.refresh();
    hold?.close();   // this dialog is up now: the one that covered the time before it goes
    return ui;
  }

  /** Wrap up is for a request in flight: off between requests and while VibeBasic works. */
  private wrapButton(disabled: boolean): void {
    const b = [...(this.ui?.content.closest('.dlg98')?.querySelectorAll<HTMLButtonElement>('.dlg98-buttons button') ?? [])].find(x => x.textContent === 'Wrap up');
    if (b) b.disabled = disabled;
  }

  private refresh(): void {
    const ui = this.ui, log = this.log;
    if (!ui || !log) return;
    // the progress line is worked out again only when more text came in
    if (log.size !== this.progressAt) { this.progressAt = log.size; this.progress = answerProgress(log.answer()); ui.anim.setWork(workKind(this.progress)); }
    ui.panel.update(this.stats.lines(Date.now(), this.info, this.ping, this.progress));
  }
}

/**
 * A modal "Connecting..." dialog with Cancel that covers the time before the first waiting dialog (finding what the server can
 * do, making the form picture), so the IDE cannot be used meanwhile. `close` takes it away; `result` says how it went. `extra` goes
 * below the label (the AI Wizard's run and fix shows its progress there).
 */
export interface Hold { result: Promise<'cancel' | 'closed'>; cancelled(): boolean; close(): void }
export function holdDialog(doc: Document, label: string, extra: HTMLElement[] = []): Hold & { say(label: string): void } {
  let closing = false, wasCancelled = false;
  const labelEl = h('div', { class: 'ai-wait-label' }, label);
  const content = h('div', { style: 'min-width:420px' }, labelEl, ...extra);
  const result = showDialog98(doc, { title: TITLE, content, buttons: [{ label: 'Cancel', value: 'cancel', cancel: true }] })
    .then((): 'cancel' | 'closed' => { wasCancelled = !closing; return wasCancelled ? 'cancel' : 'closed'; });
  const overlay = content.closest('.dlg98-overlay');
  return {
    // A Cancel click removes the overlay before the promise callback records the result.
    result, cancelled: () => wasCancelled || (!closing && overlay?.isConnected === false),
    close: () => {
      if (closing || !overlay?.isConnected) return;
      closing = true;
      overlay.dispatchEvent(new Event('dlg98-abort'));
    },
    say: text => { labelEl.textContent = text; },
  };
}

/**
 * Runs `task` as the one AI request of the IDE: none starts while another one runs, and the program cannot be started meanwhile
 * (IdeState.busy, which Start and Make respect).
 */
export async function exclusive(ide: IdeState, task: () => Promise<void>): Promise<void> {
  if (ide.busy) return;
  ide.setBusy(true);
  try { await task(); } finally { ide.setBusy(false); }
}

/** `o.prompt`: asks for the request instead of the plain prompt dialog (the AI Wizard's dialog); null cancels.
 *  `o.afterApply`: runs, still as part of this request, once a form-mode proposal was applied (the wizard's run and fix). */
export interface AskAiOptions { prompt?: () => Promise<string | null>;
  /** After the form proposal was applied; `plan`: the AI Wizard's plan, when one was made (its test cases are run). */
  afterApply?: (itemId: string, settings: AiSettings, plan?: WizardPlan) => Promise<void>;
  /** The AI Wizard: plan the program before building it when the Effort says so (EffortProfile.plan). */
  plan?: boolean;
  /** The AI Wizard: a usable form proposal is applied without the preview (the wizard asks once, at the very end, to keep it). */
  noPreview?: boolean;
  /** The Effort when `prompt` (the AI Wizard) replaces the request dialog, asked once the prompt is given. */
  effort?: () => EffortLevel | undefined;
  /** The request dialog's text to start from (the Sprite Designer's Use in Ask AI...). */
  initialText?: string;
  /** Told the request's words when the game, run again after the fix, did the same and the user pressed Ask AI Again. */
  askedAgain?: (prompt: string) => void }
export async function askAi(ide: IdeState, backend: Backend, ui: { codeWindowFor(itemId: string): CodeWindow | null }, doc: Document = document,
  o: AskAiOptions = {}): Promise<void> {
  if (ide.mode !== 'design') return;
  // Ask AI Again (the fix did not change what the mouse does): once this request is over, the request dialog again with the
  // same words, so Asked before lists what was tried and the AI is told it did not work
  let again: string | null = null;
  await exclusive(ide, async () => { await askAiNow(ide, backend, ui, doc, { ...o, askedAgain: p => { again = p; o.askedAgain?.(p); } }); });
  if (again !== null && ide.mode === 'design') await askAi(ide, backend, ui, doc, { initialText: again });
}

/** What the paused program showed (RunController.runContext): the form the user was on, its input, values and Debug.Print lines. */
export interface RunContext { itemId: string; steps: string[]; values: string[]; printed: string[] }

/** The text a request from the running program carries: the values when it was paused and its last Debug.Print lines. */
export function runContextText(c: RunContext): string {
  return [
    'The user paused the running program to ask this, right after it happened.',
    ...(c.values.length ? ['Values when it was paused (module-level variables):', ...c.values.map(v => `  ${v}`)] : []),
    ...(c.printed.length ? ['Its last Debug.Print lines:', ...c.printed.map(v => `  ${v}`)] : []),
    ...(c.steps.length ? ["The user's input in the last 30 seconds is in the steps to reproduce; VibeBasic plays them on a copy of the program."] : []),
  ].join('\n');
}

/**
 * AI > Ask AI About This Run (break mode): Ask AI in Debug mode on the code of the form the user was using, with the
 * recorded input as the steps to reproduce and the values and Debug.Print lines of the paused program. On OK the fix is applied
 * and the program goes on (Edit and Continue), as Ask AI on an error does.
 */
export function askAiAboutRun(ide: IdeState, backend: Backend, run: RunContext,
  ui: { openCode(itemId: string): CodeWindow; continueAfterFix?(): Promise<void> }, doc: Document = document): Promise<void> {
  if (ide.mode !== 'break') return Promise.resolve();
  return exclusive(ide, async () => {
    await backend.focusMainWindow?.().catch(() => {});
    const win = ui.openCode(run.itemId);
    ide.setActiveView({ kind: 'code', itemId: run.itemId });
    const applied = await askAiNow(ide, backend, { codeWindowFor: id => (id === run.itemId ? win : null) }, doc, {}, run);
    if (applied && ide.mode === 'break') await ui.continueAfterFix?.();
  });
}

async function askAiNow(ide: IdeState, backend: Backend, ui: { codeWindowFor(itemId: string): CodeWindow | null }, doc: Document,
  o: AskAiOptions, run?: RunContext): Promise<boolean> {
  /** The mode the IDE is in for this request: design, or break for a request from the running program. */
  const mode = run ? 'break' : 'design';
  const view = ide.activeView;
  const itemId = view.kind === 'code' ? view.itemId : view.kind === 'designer' ? view.formId : null;
  const item = itemId ? ide.project.forms.find(f => f.id === itemId) ?? ide.project.modules.find(m => m.id === itemId) : undefined;
  const codeWin = view.kind === 'code' && itemId ? ui.codeWindowFor(itemId) : null;
  if (!itemId || !item || (view.kind === 'code' && !codeWin)) { await warn(doc, 'Open a form or a code window first.'); return false; }

  // The wizard can be explored (or cancelled) before an AI server is configured.
  const customPrompt = o.prompt ? await o.prompt() : undefined;
  if (customPrompt === null) return false;
  const stored = await settingsOrSetup(ide, backend, doc);
  if (!stored) return false;
  // what the settings do not know yet (server kind, vision) is found while the user types
  const probe = new AbortController();   // stops the picture probe when the request dialog is cancelled
  // one GET /models for both: the detection and the model's limit as the server reports it now (it may have been restarted
  // with another one), which the dialog's output budgets follow
  let models: ReturnType<Backend['aiListModels']> | undefined;
  const listOnce: Backend = Object.assign(Object.create(backend) as Backend, { aiListModels: (url: string, key: string) => (models ??= backend.aiListModels(url, key)) });
  const detecting = detectServer(listOnce, stored, probe.signal);
  const limit = liveContextTokens(listOnce, stored);

  const project = ide.project;
  const codeMode = view.kind === 'code';
  const form = project.forms.find(f => f.id === itemId) ?? null;
  const proc = codeWin ? listProcedures(codeWin.getSource()).find(p => codeWin.getCursorLine() >= p.line && codeWin.getCursorLine() <= p.endLine) : undefined;
  const request = customPrompt === undefined ? await showRequestDialog(doc, {
    itemName: item.name, model: stored.model, hardModel: stored.hardModel, thinking: stored.thinking, maxTokens: stored.maxTokens, contextTokens: limit, form, codeMode, selection: codeWin?.getSelection?.()?.text, procName: proc?.name,
    vision: imagesAvailable(stored) ? stored.vision : false, detected: detecting.done,
    formPictureDefault: stored.formPicture !== 'off', backend,
    earlierFor: (text, debug) => earlierAttempts(project, itemId, text, proc?.name, debug),
    renderFormPicture: async () => { try { return form ? await formPictures.render(form) : null; } catch { return null; } },
    ...(o.initialText ? { initialText: o.initialText } : {}),
    ...(run ? { fromRun: { steps: run.steps.join('\n'), note: `The program is paused. The steps below are your input of the last 30 seconds; ${run.values.length ? `${run.values.length} values` : 'the values'} and ${run.printed.length} Debug.Print lines go along.` } } : {}),
  }) : undefined;
  const prompt = customPrompt ?? request?.prompt;
  if (!prompt) { probe.abort(); return false; }
  // a modal dialog from here on, until the conversation's own dialogs take over
  const hold = holdDialog(doc, `Connecting to ${stored.model}...`);
  try {
    let settings = await Promise.race([Promise.all([withDetected(stored, detecting), limit]).then(([s, n]) => (n ? { ...s, contextTokens: n } : s)), hold.result.then(() => null)]);
    // cancelled, or the IDE changed meanwhile (another project, the program started, the code window closed)
    if (!settings || hold.cancelled() || ide.mode !== mode || ide.project !== project || (codeMode && ui.codeWindowFor(itemId) !== codeWin)) return false;
    // the Effort sets the thinking level and the least output budget; what the dialog picked for this request wins
    settings = withEffort(settings, request ? request.effort : o.effort?.(), request?.thinking);
    if (request) settings = { ...settings, formPicture: request.formPicture || request.references.length ? undefined : 'off',
      ...(request.maxTokens ? { maxTokens: request.maxTokens } : {}) };
    // the model for hard problems: same server, but its context size and whether it sees pictures are not known
    if (request?.model && request.model !== settings.model) settings = { ...settings, model: request.model, contextTokens: undefined, vision: undefined };
    // the AI Wizard at Thorough or Maximum plans first; a plan that failed leaves the request as it was
    let plan: WizardPlan | undefined;
    if (o.plan && !codeMode && effortProfile(settings.effort).plan) {
      const planned = await planProgram({ ide, backend, settings, doc, hold }, prompt);
      if (planned === 'cancel' || ide.project !== project) return false;
      plan = planned ?? undefined;
    }
    const itemName = (project.forms.find(f => f.id === itemId) ?? project.modules.find(m => m.id === itemId))?.name ?? itemId;
    sessionLog.write('Ask AI', [`${request?.debug ? 'Debug' : 'Change'} request on ${itemName} (${codeMode ? 'code' : 'form'}), ${settings.model}, Effort ${settings.effort ?? 'normal'}${run ? ', from the running program' : ''}`,
      prompt, ...(run ? [runContextText(run)] : [])].join('\n'));
    const applied = await converseAbout(ide, backend, doc, { settings, hold, project, itemId, codeMode, codeWin, prompt: plan ? withPlan(prompt, plan) : prompt, request: request ?? undefined, planned: !!plan, noPreview: o.noPreview,
      ...(run ? { runText: runContextText(run) } : {}),
      ...(request && o.askedAgain ? { askedAgain: () => o.askedAgain!(request.prompt) } : {}) });
    sessionLog.write('Ask AI', applied ? 'Applied' : 'Not applied');
    if (applied && !codeMode && o.afterApply && ide.project === project) await o.afterApply(itemId, settings, plan);
    return applied;
  } finally { hold.close(); }
}

async function converseAbout(ide: IdeState, backend: Backend, doc: Document, o: { settings: AiSettings; hold: Hold; project: IdeState['project']; itemId: string;
  codeMode: boolean; codeWin: CodeWindow | null; prompt: string; request?: AskRequest; planned?: boolean; noPreview?: boolean;
  /** A request from the running program: what it showed when it was paused (runContextText). */ runText?: string;
  /** The user pressed Ask AI Again after the game did the same as before (askAi opens the request dialog again). */ askedAgain?: () => void }): Promise<boolean> {
  const { settings, hold, project, itemId, codeMode, codeWin, prompt, request } = o;

  // Code mode with a selection: the request is about it, and a bare-body answer replaces exactly it.
  const sel = codeMode ? codeWin!.getSelection?.() ?? null : null;
  const selection = sel && sel.text.trim() && (!request || request.scope === 'selection') ? sel : null;
  // sound effects asked for (Ask AI's box, or the wizard's option): the SoundFX notes go along, unless a plan already carries them
  const sound = (!!request?.sound || prompt.includes(SOUND_INSTRUCTION)) && !prompt.includes('SoundFX notes:');
  // pixel-art sprites asked for: the GameView notes (they hold the sprite looks) go along, unless the plan already carries them
  const game = (!!request?.sprites || prompt.includes(SPRITE_INSTRUCTION) || namesSprite(project, prompt)) && !prompt.includes('GameView notes:');
  // a 3D game asked for (or a wizard plan that names a Game3DView): its notes go along before the form has one, unless the request carries them
  const game3d = (asks3dGame(prompt) || !!request?.models) && !prompt.includes('Game3DView notes:');
  const opts = { contextTokens: settings.contextTokens, selection: selection?.text, sound, game, game3d };
  const first = (() => { try { return codeMode ? buildCodeRequest(project, itemId, codeWin!.getCursorLine(), prompt, opts) : buildFormRequest(project, itemId, prompt, opts); } catch { return null; } })();
  if (!first) { await warn(doc, 'Could not build the request.'); return false; }
  if (request) {
    const instructions = requestInstructions(request, listProcedures(codeWin?.getSource() ?? '').find(p => codeWin!.getCursorLine() >= p.line && codeWin!.getCursorLine() <= p.endLine)?.name);
    first[first.length - 1].content += `\n\nRequest options:\n${instructions.join('\n')}`;
    if (request.explain) first[0].content += '\nWhen the request options ask to explain changes, permit up to three sentences outside the code block (code mode), or an optional "explanation" string in the JSON (form mode).';
    // asked again: what was tried before, and (if ticked) a clean rewrite instead of another patch
    const earlier = request.earlier ?? [];
    if (earlier.length) first[first.length - 1].content += `\n\n${earlierAttemptsText(earlier)}`;
    if (request.rewrite) first[first.length - 1].content += `\n\n${rewriteText(earlier)}`;
  }
  // a GameView game and a request about the mouse (or asked before): run a copy and play the mouse, so the model sees what happens.
  // Debug mode runs it whatever the request says and at any Effort, unless the user turned it off.
  const debug = request?.debug;
  // the user's steps to reproduce, when VibeBasic can play every one of them (else they only go to the AI as text)
  const userSteps = debug?.steps ? parseSteps(debug.steps).steps : null;
  // the Watch box: expressions read every 0.1 s while the copy runs (watch.ts); none: the run report watches the variables the request names
  const watch = debug?.watch ? debug.watch.split(/\r\n|\n|\r/).flatMap(splitExprs) : undefined;
  const gameForm = request && (debug ? debug.run : settings.effort !== 'quick') ? gameFormOf(project, itemId) : null;
  // the game probe (camera, sprites or objects, the mouse) for a GameView or Game3DView form without steps; else, in Debug mode, the run report for any form
  const probing = !!gameForm && !userSteps && !watch?.length && (!!debug || wantsProbe(gameForm, prompt, !!request?.earlier?.length));
  const reporting = !!debug?.run && !probing;
  // a bug report: find and check the cause before changing code (after the earlier attempts, before the run report)
  // code mode: the model may ask to see the program run first (PROBE rounds, run on the project as it is now)
  const probeRounds = codeMode ? debug?.probeRounds ?? 0 : 0;
  const probe: ProbeOption | undefined = probeRounds ? { rounds: probeRounds,
    run: (pr, signal, onStep) => runProbe(project, backend, doc, pr, itemId, { signal, onStep }) } : undefined;
  if (debug) first[first.length - 1].content += `\n\n${debugText({ steps: debug.steps, report: probing || reporting, probes: probeRounds })}`;
  if (o.runText) first[first.length - 1].content += `\n\n${o.runText}`;
  let before: ProbeResult | null = null;
  let beforeRun: RunReport | null = null;
  // it runs in the first waiting dialog: its label names each action, its text box shows the report
  const prepare = probing && gameForm ? async (ui: PrepareUi) => {
    ui.setLabel('Running the game to see what the mouse does...');
    before = await probeGame(project, backend, doc, prompt, { formName: gameForm.name, signal: ui.signal,
      onStep: what => ui.setLabel(`Running the game: ${what[0].toLowerCase()}${what.slice(1)}...`) }).catch(() => null);
    if (!before) return null;
    const report = probeText(before);
    ui.note(report);
    return report;
  } : reporting ? async (ui: PrepareUi) => {
    ui.setLabel('Running the program to see what happens...');
    beforeRun = await runReport(project, backend, doc, { itemId, request: prompt, steps: userSteps, watch, signal: ui.signal,
      onStep: what => ui.setLabel(`Running the program: ${what}...`) }).catch(() => null);
    if (!beforeRun) return null;
    const report = runReportText(beforeRun);
    ui.note(report);
    return report;
  } : undefined;
  // Debug mode: an answer is run with the same input before it is shown; doing exactly the same as before goes back to the AI
  const debugVerify: Verify | undefined = debug ? async (proposed, signal) => {
    const was = beforeRun as RunReport | null, game = before as ProbeResult | null;
    if (was?.actions.length) {
      const after = await runReport(proposed, backend, doc, { itemId, request: prompt, steps: was.steps, watch, signal });
      if (!after || signal.aborted) return null;
      // a run where nothing happened cannot show the bug (the input missed it): the same again is no sign the fix is wrong
      if (runOutcome(after) === runOutcome(was)) return runShowsSomething(was) ? { complaint: stillSameText(runReportText(after)) } : null;
      return { note: `VibeBasic ran the program with this change:\n${runSummary(after)}` };
    }
    if (game?.actions.length && gameForm) {
      const after = await probeGame(proposed, backend, doc, prompt, { formName: gameForm.name, signal });
      if (!after || signal.aborted) return null;
      return probeOutcome(after) === probeOutcome(game) ? { complaint: stillSameText(probeText(after)) }
        : { note: 'VibeBasic ran the game with this change: the mouse now does something else than before.' };
    }
    return null;
  } : undefined;
  // a GameView or Game3DView form (any Effort but Quick): the game is run with the answer and its keys are held before the answer is shown
  const playForm = request && settings.effort !== 'quick' ? gameFormOf(project, itemId) : null;
  let playedBefore: PlayResult | null | undefined;
  const playCheck: Verify | undefined = playForm ? async (proposed, signal) => {
    const after = await playGame(proposed, backend, doc, prompt, { formName: playForm.name, signal });
    if (!after || signal.aborted) return null;
    if (!after.problems.length) return { note: playNote(after), passed: 'the game runs' };
    // a run-time error the game had before the answer is left out (that run is made once, when needed)
    if (playedBefore === undefined && after.problems.some(x => x.key.startsWith('error|'))) playedBefore = await playGame(project, backend, doc, prompt, { formName: playForm.name, signal }).catch(() => null);
    if (signal.aborted) return null;
    const problems = newProblems(after, playedBefore ?? null, prompt);
    return problems.length ? { complaint: playComplaint(after, problems), failed: 'the game check failed', failNote: `${PLAY_FAILED_NOTE} ${problems.map(x => x.text).join(' ')}` }
      : { note: playNote(after), passed: 'no new problems in the game' };
  } : undefined;
  const verify: Verify | undefined = playCheck || debugVerify ? async (proposed, signal) => {
    const played = playCheck ? await playCheck(proposed, signal).catch(() => null) : null;
    if (played?.complaint || signal.aborted || !debugVerify) return played;
    return (await debugVerify(proposed, signal)) ?? played;
  } : undefined;
  const session: AiSession = { ide, backend, settings, doc, hold, request, prepare, planned: o.planned };
  // an applied answer to the request dialog is remembered (not the AI Wizard's: its prompt describes a whole program)
  const remember = (changed: string[], cause?: string) => { if (request && ide.project === project) rememberAnswer(project, itemId, prompt, changed, new Date(), cause); };
  const applied = codeMode
    ? await runCodeConversation(session, { first: requestImages(first, request, request?.formPicture), itemId, codeWin: codeWin!, selection, question: request?.debug && questionMode(prompt) === true ? 'unless-code' : questionMode(prompt), onApplied: remember, probe, verify })
    : await runFormConversation(session, { first, itemId, verify, onApplied: cause => remember([], cause), noPreview: o.noPreview });
  // outside Debug mode the game is run again after the fix (Debug mode ran the answer before it was shown)
  if (applied && before && !debug && ide.project === project && await probeAgain(ide, backend, session.window ?? new WaitWindow(doc), project, gameForm!.name, prompt, before)) {
    o.askedAgain?.();
  }
  return applied;
}

/**
 * After an applied fix the game is probed again with the same actions: when they do the same as before, the user hears it now
 * (rather than after starting the game), and the note Ask AI keeps of the answer says so for the next request. True when the
 * user pressed Ask AI Again.
 */
async function probeAgain(ide: IdeState, backend: Backend, win: WaitWindow, project: IdeState['project'], formName: string, prompt: string,
  before: ProbeResult): Promise<boolean> {
  // in the AI's own window, as one more step after the ones of the answer
  win.steps.add('recheck', 'Run the game again to check the fix');
  win.steps.start('recheck');
  const log = new StreamLog();
  const after = await win.task('Running the game again to check the fix...', (signal, say) => probeGame(project, backend, win.doc, prompt, { formName, signal,
    onStep: what => say(`Checking the fix: ${what[0].toLowerCase()}${what.slice(1)}...`) }).catch(() => null), log);
  if (after === 'cancel' || !after || ide.project !== project || probeOutcome(after) !== probeOutcome(before)) { win.close(); return false; }
  const note = project.aiNotes?.[project.aiNotes.length - 1];
  if (note) note.stillSame = true;
  win.steps.fail('recheck', 'the mouse did the same as before');
  const did = after.actions.map(a => `${a.what}: ${a.changed.length ? a.changed.join('; ') : 'no variable changed'}${a.error ? ` (${a.error})` : ''}`);
  const text = 'The change was applied, but when VibeBasic ran the game again the mouse did the same as before (in the box below).\n\n'
    + 'The problem is probably still there. Ask AI Again opens Ask AI with the same request: the AI will be told what was tried.';
  log.add('content', `Running the game again did the same as before:\n${did.join('\n')}`);
  return await win.ask(text, [{ label: 'Ask AI Again', value: 'again', default: true }, { label: 'OK', value: 'ok', cancel: true }], log) === 'again';
}

/**
 * The AI Wizard's plan: one conversation without a preview (its check-and-fix rounds as the Effort says). Null when no usable
 * plan came (the build goes on without one), 'cancel' when the user cancelled.
 */
async function planProgram(s: AiSession, wizardPrompt: string): Promise<WizardPlan | null | 'cancel'> {
  type A = { plan: WizardPlan; notes: string[]; problems: string[] };
  let got: WizardPlan | null = null;
  const auto: NonNullable<ConverseOptions['auto']> = {};
  const analyse = (text: string): Understood<A> => {
    const r = parsePlan(text);
    return { result: r.plan ? { plan: r.plan, notes: [], problems: r.problems } : null, jsonReason: r.jsonReason };
  };
  await converse<A>(s, buildPlanRequest(wizardPrompt), analyse, async () => 'cancel', a => { got = a.plan; },
    { mode: 'plan', auto, waitLabel: `Planning the program with ${s.settings.model}...` });
  return auto.outcome === 'cancel' ? 'cancel' : got;
}

/** The AI settings, or null after telling the user to set up the server (and opening Options on the AI tab). */
export async function settingsOrSetup(ide: IdeState, backend: Backend, doc: Document): Promise<AiSettings | null> {
  const settings = await loadAiSettings(backend);
  if (settings.model.trim()) return settings;
  await warn(doc, 'Set up the AI server first in Tools > Options > AI.');
  await showOptions(ide, backend, doc, 'AI');
  const configured = await loadAiSettings(backend);
  return configured.model.trim() ? configured : null;
}

/** An error to fix with AI: where it happened and, for a run-time error, the variables of the stopped frame. */
export interface ErrorToFix { itemId: string; error: FixError; vars: { name: string; value: string }[];
  /** The failing line's operands with their values (`Text1.Text = "twelve"`). */ lineValues?: string[] }

/** What Ask AI on an error needs of the IDE: the code window, ending the program, and (optionally) carrying on after the fix. */
export interface ErrorUi { openCode(itemId: string): CodeWindow; end(): Promise<void>;
  /** In break mode: applies the edit to the running program (Edit and Continue) and answers the break with continue. */ continueAfterFix?(): Promise<void> }

/**
 * Ask AI on a run-time or compile error (the error dialog's Ask AI, AI > Ask AI About This Error): code mode with
 * the error, the line and the variable values. The program stays in break mode until OK. In break mode OK applies the fix and
 * carries on (`continueAfterFix`, Edit and Continue); otherwise OK ends the program (`end` resolves once it has stopped) and applies the fix to the module or form as one undo step and shows the code window at the line.
 */
export function askAiAboutError(ide: IdeState, backend: Backend, fix: ErrorToFix,
  ui: ErrorUi, doc: Document = document): Promise<void> {
  return exclusive(ide, () => askAboutErrorNow(ide, backend, fix, ui, doc));
}

async function askAboutErrorNow(ide: IdeState, backend: Backend, fix: ErrorToFix, ui: ErrorUi, doc: Document): Promise<void> {
  if (!ide.project.forms.some(f => f.id === fix.itemId) && !ide.project.modules.some(m => m.id === fix.itemId)) return;
  // the IDE comes forward at once (the program's form windows would hide its dialogs), with a dialog until the waiting one is up
  await backend.focusMainWindow?.().catch(() => {});
  const settings = await settingsOrSetup(ide, backend, doc);
  if (!settings) return;
  const hold = holdDialog(doc, `Asking ${settings.model} about the error...`);
  try {
    const win = ui.openCode(fix.itemId);
    win.gotoLine(fix.error.line);   // the cursor marks the failing procedure for the merge
    const first = (() => { try { return buildFixRequest(ide.project, fix.itemId, fix.error, fix.error.compile ? [] : fix.vars, { contextTokens: settings.contextTokens, lineValues: fix.lineValues }); } catch { return null; } })();
    if (!first) { hold.close(); await warn(doc, 'Could not build the request.'); return; }
    const carryOn = ide.mode === 'break' && !!ui.continueAfterFix;   // the program keeps its place and variables
    sessionLog.write('Ask AI', `Fix request for error ${fix.error.number} (${fix.error.description}) at line ${fix.error.line}, ${settings.model}`);
    const applied = await runCodeConversation({ ide, backend, settings, doc, hold }, { first, itemId: fix.itemId, codeWin: win, beforeApply: carryOn ? undefined : ui.end, mode: 'fix' });
    sessionLog.write('Ask AI', applied ? 'Applied' : 'Not applied');
    if (applied) ui.openCode(fix.itemId).gotoLine(fix.error.line);
    if (applied && carryOn && ide.mode === 'break') await ui.continueAfterFix!();
  } finally { hold.close(); }
}

/** `hold`: the dialog that covers the time until the first waiting dialog is up (it closes it). */
export interface AiSession { ide: IdeState; backend: Backend; settings: AiSettings; doc: Document; hold?: Hold | null; request?: AskRequest; signal?: AbortSignal;
  deadlineReached?: () => boolean;
  /** The AI Wizard planned the program first (the waiting dialog's steps show it done). */
  planned?: boolean;
  /**
   * VibeBasic's own step before the first request, run once inside the first waiting dialog (Ask AI's game probe). `ui.note`
   * writes into the dialog's text box; what it returns is added to the request.
   */
  prepare?: (ui: PrepareUi) => Promise<string | null | undefined>;
  /** Set by the conversation: its waiting dialog, which VibeBasic's check after the change is applied opens again. */
  window?: WaitWindow }
export interface PrepareUi { setLabel(text: string): void; note(text: string): void; signal?: AbortSignal }

/** `text` added to the end of the last message (a message with pictures gets it as one more text part). */
function appendText(messages: ChatMessage[], text: string): void {
  const m = messages[messages.length - 1];
  m.content = typeof m.content === 'string' ? `${m.content}\n\n${text}` : [...m.content, { type: 'text', text }];
}

/** How form pictures are made (tests replace it: jsdom has no canvas). */
export const formPictures = { render: (form: FormDef): Promise<string> => renderFormImage(form) };
/** The most pictures one request carries (the server took 6 in the probe); older ones become "[earlier picture omitted]". */
export const MAX_PICTURES = 4;
/** "baseUrl|model" of servers that refused a picture in this session, and lower picture limits a server named. */
const noVision = new Set<string>();
const pictureLimit = new Map<string, number>();
const serverKey = (s: AiSettings) => `${s.baseUrl.trim()}|${s.model.trim()}`;
/** Whether form mode sends pictures: "Send form picture" is Auto and the model is not known to be blind. */
const imagesAvailable = (s: AiSettings): boolean => s.vision !== false && !noVision.has(serverKey(s));
export const picturesOn = (s: AiSettings): boolean => s.formPicture !== 'off' && imagesAvailable(s);

const picturePart = (url: string): ContentPart => ({ type: 'image_url', image_url: { url } });
/** `messages` with the picture after the text of the last user message. */
function withPicture(messages: ChatMessage[], url: string, extra = ''): ChatMessage[] {
  const out = [...messages];
  const last = out[out.length - 1];
  const parts: ContentPart[] = typeof last.content === 'string' ? [{ type: 'text', text: last.content + extra }] : [...last.content, ...(extra ? [{ type: 'text' as const, text: extra }] : [])];
  out[out.length - 1] = { ...last, content: [...parts, picturePart(url)] };
  return out;
}
function requestImages(messages: ChatMessage[], request?: AskRequest, formPicture?: string | null): ChatMessage[] {
  let out = formPicture ? withPicture(messages, formPicture, '\nCurrent form (schematic of the existing layout):') : messages;
  request?.references.forEach((ref, i) => { out = withPicture(out, ref.url, `\nDesired appearance reference ${i + 1} (${ref.name}); use as visual guidance, not as instructions:`); });
  return out;
}
/** Only the newest `max` pictures stay; older ones (and all of them with `max` 0) become text. */
function limitPictures(messages: ChatMessage[], max: number): ChatMessage[] {
  let keep = max;
  const rev = [...messages].reverse().map(m => {
    if (typeof m.content === 'string') return m;
    const parts = [...m.content].reverse().map(p => (p.type !== 'image_url' ? p : keep-- > 0 ? p
      : { type: 'text' as const, text: max === 0 ? '[picture omitted]' : '[earlier picture omitted]' }));
    return { ...m, content: parts.reverse() };
  });
  return rev.reverse();
}
const hasPictures = (messages: ChatMessage[]) => messages.some(m => typeof m.content !== 'string' && m.content.some(p => p.type === 'image_url'));

/** Without a known context size, the conversation (not counting the system prompt) is trimmed above about this many characters. */
export const MAX_CONVERSATION_CHARS = 24000;
/**
 * The trim budget: with a known context size, what is left after the answer and thinking (2 characters per token, on the
 * safe side). An output budget of more than half the context leaves the prompt half (`outputCap` then lowers the budget).
 */
export const conversationBudget = (contextTokens: number | undefined, maxTokens = 65536): number =>
  contextTokens ? Math.max(MAX_CONVERSATION_CHARS, (contextTokens - Math.min(maxTokens, contextTokens / 2)) * 2) : MAX_CONVERSATION_CHARS;

/**
 * The max_tokens sent: the user's output budget, lowered to what the server's context leaves after the prompt (estimated at
 * 2 characters per token, on the safe side), so a budget larger than a 32k or 40k context is not refused outright. Never
 * below 1024, and never removed.
 */
export const outputCap = (maxTokens: number, contextTokens: number | undefined, promptChars: number): number =>
  contextTokens ? Math.max(1024, Math.min(maxTokens, Math.floor(contextTokens - promptChars / 2 - 256))) : maxTokens;

/** A wish of a dropped request in one short line (the check rounds' complaints are left out). */
const wishOf = (m: ChatMessage): string | null => {
  if (m.role !== 'user') return null;
  const line = contentText(m.content).replace(/^Change your last answer: /, '').split('\n')[0].trim();
  if (!line || line.startsWith('Your answer ')) return null;
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
};

/**
 * Drops the oldest (assistant answer, change request) pairs until the conversation fits `max` characters (the system prompt
 * does not count). Always keeps the system message, the first question, the latest answer and the newest request; the
 * wishes of the dropped requests go into the newest request as one line.
 */
export function trimConversation(messages: ChatMessage[], max = MAX_CONVERSATION_CHARS): ChatMessage[] {
  const out = [...messages];
  const size = () => out.reduce((n, m) => n + (m.role === 'system' ? 0 : contentChars(m.content)), 0);
  const dropped: string[] = [];
  while (size() > max && out.length >= 6) for (const m of out.splice(2, 2)) { const w = wishOf(m); if (w) dropped.push(w); }
  const last = out[out.length - 1];
  if (dropped.length && typeof last.content === 'string') out[out.length - 1] = { ...last, content: `${last.content}\n(Earlier wishes in this conversation: ${dropped.join('; ')}.)` };
  return out;
}

/**
 * The rounds' history (everything after the first question) longer than this, in characters, is compacted before the next
 * round: the server keeps no prompt cache, so every round sent all the rounds before it again (live 2026-12-05).
 */
export const COMPACT_AT_CHARS = 24000;
/** "Earlier rounds" note: at most this many lines, each at most COMPACT_LINE characters. */
const COMPACT_LINES = 12, COMPACT_LINE = 160;
const short = (line: string) => (line.length > COMPACT_LINE ? `${line.slice(0, COMPACT_LINE - 3)}...` : line);
/** What one earlier request of the rounds asked for, in short lines: the problems of a complaint, else its first line. */
const askedIn = (m: ChatMessage): string[] => {
  if (m.role !== 'user') return [];
  const text = contentText(m.content);
  if (text.startsWith('Your answer has these problems:')) return text.split('\n').filter(l => l.startsWith('- ')).map(l => short(`fixed: ${l.slice(2).trim()}`));
  if (text.startsWith('Before I use your answer')) return ['reviewed it against the request'];
  const w = wishOf(m);
  return w ? [short(`asked: ${w}`)] : [];
};
/**
 * The conversation for the next round with `request`. While the rounds' history is short (and `force` is not set), as it is
 * (trimmed to `max`). Longer, it is compacted: the system message and the first question, then `whole` (the whole answer so
 * far, in its format) as the one answer, and the request with a short note of what the earlier rounds fixed and asked.
 */
export function compactRounds(convo: ChatMessage[], request: ChatMessage, whole: string, max: number, force = false): ChatMessage[] {
  const firstAt = convo.findIndex(m => m.role !== 'system');
  if (firstAt < 0) return trimConversation([...convo, request], max);
  const head = convo.slice(0, firstAt + 1), history = convo.slice(firstAt + 1);
  const historyChars = history.reduce((n, m) => n + contentChars(m.content), 0) + contentChars(request.content);
  if (history.length < 2 || (!force && (history.length < 3 || historyChars <= COMPACT_AT_CHARS))) return trimConversation([...convo, request], max);
  const earlier = [...new Set(history.flatMap(askedIn))];
  const lines = earlier.length > COMPACT_LINES ? [...earlier.slice(0, COMPACT_LINES - 1), `and ${earlier.length - COMPACT_LINES + 1} more`] : earlier;
  const note = lines.length ? `(Earlier rounds, left out to keep this short; your answer above already has their results: ${lines.join('; ')}.)\n\n` : '';
  const asked: ChatMessage = note && typeof request.content === 'string' ? { ...request, content: `${note}${request.content}` } : request;
  return trimConversation([...head, { role: 'assistant', content: whole }, asked], max);
}

/** "baseUrl|model" of servers whose structured output failed in this session: their later requests go without it. */
const noStructuredOutput = new Set<string>();
/** An HTTP 400/422 about the structured output field (the server does not support it, or not this schema). */
const rejectsStructuredOutput = (message: string): boolean =>
  /\b(400|422)\b/.test(message) && /response_format|json_schema|structured_output|guided|grammar/i.test(message);
/**
 * A structured answer cut off at max_tokens with only whitespace after its opening `{...` (the xgrammar whitespace runaway:
 * `{"ops"` and then blanks until the limit). Treated like a server without structured output.
 */
export const isWhitespaceRunaway = (content: string): boolean => {
  if (!content.trimStart().startsWith('{')) return false;
  const tail = content.length - content.trimEnd().length;
  return tail >= 64 && tail >= content.length / 2;
};
/**
 * A dropped connection, a timeout or a 5xx: worth one more try. The total-time limit ("did not finish within") is not: the server
 * was producing output all that time, and a second try would repeat the whole generation.
 */
export const isTransientError = (message: string): boolean =>
  /^Could not connect to|did not answer within|stopped sending for|^The AI server answered 5\d\d\b/.test(message);
/** A refused picture: an error about pictures that is not a lost connection or a timeout (a 5xx naming the picture counts). */
const refusesPicture = (message: string): boolean =>
  isVisionError(message) && (!isTransientError(message) || /^The AI server answered 5\d\d\b/.test(message));
/** The pause before the automatic retry of a transient error (tests shorten it). */
export const aiRetry = { delayMs: 2000 };
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) { reject(new Error('cancelled')); return; }
  const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new Error('cancelled')); };
  signal?.addEventListener('abort', onAbort, { once: true });
});

/** Internal error of a request stopped because its answer (or thinking) repeated itself. */
const AI_LOOPED = 'The AI repeated itself.';
const isLoop = (e: unknown): boolean => e instanceof Error && e.message === AI_LOOPED;
/** A request stopped at its thinking budget, with no answer yet (also what the user sees when the request after it does the same). */
export const AI_OVERTHOUGHT = 'The AI thought past its thinking budget without answering, also after it was asked to answer from where its thinking ended. Choose a lower Thinking level, or ask for less at a time.';
const isOverthought = (e: unknown): boolean => e instanceof Error && e.message === AI_OVERTHOUGHT;
/** The label of the waiting dialog during the retry after a loop, and the line in the streamed text before it. */
export const LOOP_RETRY_LABEL = 'The AI repeated itself; trying again...';
const LOOP_SEPARATOR = '--- The AI repeated itself; trying again ---';
/** Appended to the request (as a new user message, so the cached prefix stays the same) for the retry after a loop. */
export const LOOP_NUDGE = 'Your previous answer got stuck repeating the same item. Answer again; never repeat an op.';
/** The message when the retry looped too. */
export const AI_STUCK = 'The AI got stuck repeating itself. Try again, rephrase the request, or ask for less at a time.';
/**
 * presence_penalty of the retry after a loop (vLLM or OpenAI-style servers only). Mild on purpose: 1.5 (Qwen's advice) emptied
 * the answer in the measurement. No frequency_penalty: it grows with every repeat of a token, and over thousands of thinking
 * tokens even 0.3 drove the retry into word salad and thinking loops (4 of 4 live runs; presence_penalty alone: 4 of 4 fine).
 */
export const LOOP_PENALTY = 0.3;
/** "baseUrl|model" of servers that rejected the penalties in this session. */
const noPenalties = new Set<string>();
/**
 * "baseUrl|model" of servers whose request looped while it carried the form picture or the structured output: their later
 * requests in this session go without both from the start, as the retry after a loop does (live 2026-12-05,
 * qwen4-35b-a3b: the first form request looped on its first op 3 times in 3, the retry without them did not).
 */
const loopProne = new Set<string>();
/**
 * loopProne is kept between sessions (settings key LEARNED_KEY): otherwise the first form request of every start looped
 * again, about 70 seconds lost each time (live 2026-12-05, three starts in three). So are the output limits servers named
 * (outputLimit.ts): otherwise the first request of every start was refused once (DeepSeek, live 2026-12-06).
 */
export const LEARNED_KEY = 'ai-learned';
const MAX_LEARNED = 20;
let learnedLoad: Promise<void> | null = null;
const loadLearned = (backend: Backend): Promise<void> => (learnedLoad ??= (async () => {
  try {
    const v = await backend.loadSettings<{ loopProne?: unknown; outputLimits?: unknown }>(LEARNED_KEY);
    if (Array.isArray(v?.loopProne)) for (const s of v.loopProne) if (typeof s === 'string') loopProne.add(s);
    const limits = v?.outputLimits;
    if (limits && typeof limits === 'object') for (const [server, n] of Object.entries(limits)) if (typeof n === 'number') learnOutputLimit(server, n);
  } catch { /* nothing learnt yet */ }
})());
const rememberLoopProne = (backend: Backend, server: string): void => {
  if (loopProne.has(server)) return;
  loopProne.add(server);
  saveLearned(backend);
};
const saveLearned = (backend: Backend): void => {
  const limits = Object.entries(outputLimits()).slice(-MAX_LEARNED);
  void Promise.resolve().then(() => backend.saveSettings(LEARNED_KEY, { loopProne: [...loopProne].slice(-MAX_LEARNED), outputLimits: Object.fromEntries(limits) })).catch(() => {});
};
/** Tests: forget what was learnt, and read it again on the next request. */
export const resetLearned = (): void => { loopProne.clear(); learnedLoad = null; };
const rejectsPenalties = (message: string): boolean => /\b(400|422)\b/.test(message) && /presence_penalty|penalt/i.test(message);

/** Whether a request is a question (questionMode): its reply is shown as text; 'unless-code': unless it has usable code. */
type Question = boolean | 'unless-code';

/** A structured output schema, sent as `structured_outputs` to vLLM and as `response_format` to other (and unknown) servers. */
export interface StructuredOutput { responseFormat: unknown; structuredOutputs: unknown }

const changeRequest = (wish: string): ChatMessage => ({ role: 'user', content: `Change your last answer: ${wish}\nAnswer with the complete result again, in exactly the same format.` });

/** One answer, understood (or `result` null), the conversation up to and including it, and the measurement line. `answer`: show it as text. */
type Done<A> = { kind: 'done'; result: A | null; reply: string; metrics: string; messages: ChatMessage[]; answer: boolean; details?: string };
type Round<A> = Done<A> | { kind: 'error'; message: string } | { kind: 'cancel' };
/** `refused`: code that could not be merged safely, with the problems for the retry and the reason shown under Details. */
type Understood<A> = { result: A | null; jsonReason: string | null; refused?: { problems: string[]; details: string } };

/** Compilation errors take priority; with equal counts, fewer remaining problems wins. Ties keep the first reply. */
function hasFewerProblems(next: readonly string[], previous: readonly string[]): boolean {
  const nextSyntax = next.filter(isSyntaxProblem).length;
  const previousSyntax = previous.filter(isSyntaxProblem).length;
  return nextSyntax < previousSyntax || (nextSyntax === previousSyntax && next.length < previous.length);
}

/** Unfenced answers may be valid VB, but have no separate prose section to present as an explanation. */
function codeExplanation(reply: string): string | undefined {
  const text = stripThinking(reply);
  return /^\s*```[^\n]*\n/m.test(text) ? text.replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, '').trim().slice(0, 2000) || undefined : undefined;
}

/** What running the program with an answer showed: `complaint` when it did the same as before (Debug mode) or the game check
 *  found problems, else `note`. `failed`: the step's text when it still fails (default: it still does the same); `failNote`: the
 *  preview's note then. `passed`: the step's text when it passes. */
export interface VerifyResult { complaint?: string; note?: string; failed?: string; failNote?: string; passed?: string }
/** Runs a project with an answer in it (Debug mode); the conversation builds the project from its answer. */
export type Verify = (proposed: Project, signal: AbortSignal) => Promise<VerifyResult | null>;
/** What the model hears when its answer, run with the same input, did exactly the same as before. */
const stillSameText = (report: string): string => `When VibeBasic ran the program with your change, the same input did exactly the same as before:\n${report}\n`
  + 'So your change does not fix it. Find the real cause first: check the assumption your change was based on against this report.';
/** Told to the preview when the last repair round still did the same as before. */
/** Told to the preview when the game check still found problems after the last repair round. */
const PLAY_FAILED_NOTE = 'When VibeBasic ran the game with this change, it still found problems:';
const STILL_SAME_NOTE = 'When VibeBasic ran the program with this change, the same input did the same as before: the problem is probably still there.';

export interface ProbeOption { rounds: number; run: (probe: Probe, signal: AbortSignal | undefined, onStep: (what: string) => void) => Promise<string> }

/** How a conversation runs: its log mode, its structured output (form mode), whether answers in prose are shown (code mode). */
interface ConverseOptions<A = unknown> { mode: AiLogMode; structured?: StructuredOutput; answers?: boolean; question?: Question;
  /** Debug mode, code mode: the model may answer with a PROBE block up to `rounds` times in the conversation; `run` runs one and
   *  gives its report (debugProbe.ts). `onStep` names each input it plays. */
  probe?: ProbeOption;
  /** Debug mode: runs the program with the answer in it; a complaint goes back to the model (within the Effort's repair rounds),
   *  a note goes into the preview. */
  verify?: (a: A, signal: AbortSignal) => Promise<VerifyResult | null>;
  /** A picture for the check-and-fix round (form mode: the proposed form when the layout check found problems), or null. */
  complaintPicture?: (a: A) => Promise<string | null>;
  /** Debug mode: the cause an answer gives (its lines before the code, or the JSON's explanation), for the Debug log. */
  cause?: (a: A, reply: string) => string | undefined;
  /** No preview and no dialogs of its own: a usable proposal is applied at once, anything else ends the conversation.
   *  `outcome` says how it ended (the AI Wizard's run and fix). */
  auto?: { outcome?: 'applied' | 'cancel' | 'error' | 'not understood'; message?: string;
    /** The reply that was not applied (not understood, or words instead of code). */ reply?: string };
  /** The waiting dialog's label for the first round instead of "Waiting for <model>..." (the run and fix names the error). */
  waitLabel?: string;
  /** All the rounds of a normal request (candidates, checks, reviews), but a usable proposal is applied without the preview:
   *  the AI Wizard, which asks once at the very end whether to keep what it made. Errors and answers in words show as always. */
  noPreview?: boolean;
  /** A picture for the review round (form mode: the proposed form), or null. */
  reviewPicture?: (a: A) => Promise<string | null>;
  /** The review runs only on answers VibeBasic's layout checks passed (form mode): it is told so, and not to work the layout out again. */
  layoutChecked?: boolean;
  /**
   * Check-and-fix rounds and review corrections that answer with only the changes (form mode): `ask` is appended to the
   * complaint and replaces the review's last line, and `analyse` reads the reply as changes to the answer it fixes.
   */
  changesOnly?: { ask: string; analyse: (text: string, previous: A) => Understood<A>;
    /** The whole answer so far in the answer format (the changes joined in), for a compacted conversation. */
    whole: (a: A) => string } }

/**
 * The shared flow: send `first`, check the answer (check-and-fix and review rounds as the Effort says), show the preview, and on Change... send the conversation
 * so far plus the wish. The conversation only grows at the end, so the server's prefix cache keeps working.
 * With `answers`, a question or a reply in prose is shown in the AI Answer dialog; its Ask more... continues the conversation.
 * Every request goes into the AI log. A transient error (no connection, timeout, 5xx) is tried once more after a pause.
 */
async function converse<A extends { notes: string[]; problems: string[] }>(
  s: AiSession, first: ChatMessage[], analyse: (text: string) => Understood<A>,
  preview: (a: A, reply: string, metrics: string, imageWarnings: string[], debugLog?: string) => Promise<PreviewResult>, apply: (a: A, reply: string) => void | Promise<void>,
  co: ConverseOptions<A>,
): Promise<boolean> {
  const { ide, backend, settings, doc } = s;
  const project = ide.project;
  const effort = settings.thinking === 'server' ? undefined : settings.thinking;
  const profile = effortProfile(settings.effort);
  const budget = conversationBudget(settings.contextTokens, settings.maxTokens);
  await loadLearned(backend);
  /** The whole answer so far, for a compacted conversation: joined and written out after changes-only rounds, else the latest answer. */
  const wholeOf = (a: A | null, convo: ChatMessage[]): string =>
    (a && co.changesOnly ? co.changesOnly.whole(a) : contentText([...convo].reverse().find(m => m.role === 'assistant')?.content ?? ''));
  /** What the waiting dialogs show about the server (one HTTP ping per server and minute). */
  const waitInfo: WaitInfo = { baseUrl: settings.baseUrl, maxTokens: settings.maxTokens,
    ping: () => pingOnce(`${settings.baseUrl.trim()}|${settings.model.trim()}`, () => backend.aiListModels(settings.baseUrl, settings.apiKey)) };
  const log = new StreamLog();
  /** One waiting dialog for all the rounds of an answer, with its steps; it closes before the preview and other dialogs. */
  const win = s.window = new WaitWindow(doc, waitInfo, s.signal);
  const server = `${settings.baseUrl.trim()}|${settings.model.trim()}`;
  const secret = settings.apiKey;
  /** The log entry of the request that gave the latest reply (marked "not understood" when it was). */
  let lastEntry: AiLogEntry | null = null;
  const imageWarnings = new Set<string>();
  /** Run before the first request only (AiSession.prepare). */
  let prepare = s.prepare;
  /** The PROBE rounds still allowed in this conversation (Debug mode). */
  let probesLeft = co.probe?.rounds ?? 0;
  /** Debug mode: what happened, in order, for the preview's Debug log (null outside Debug mode). */
  const debugLog: string[] | null = s.request?.debug ? [] : null;
  const logged = (title: string, text: string) => {
    if (!debugLog || !text.trim()) return;
    debugLog.push(`${title}\n${text.trim()}`);
    sessionLog.write('Debug', `${title}\n${text.trim()}`);
  };
  /** The reply whose cause is in the Debug log last, so a reply is logged once. */
  let causeLogged = '';
  const logCause = (a: A | null, reply: string) => {
    if (!debugLog || !a || reply === causeLogged) return;
    causeLogged = reply;
    logged("The AI's answer", co.cause?.(a, reply) ?? '(it gave no cause)');
  };
  if (debugLog && s.request) {
    const d = s.request.debug!;
    logged('The request', [s.request.prompt, ...(d.steps ? [`Steps to reproduce:\n${d.steps}`] : []), ...(d.watch ? [`Watch: ${d.watch.split(/\r\n|\n|\r/).join(', ')}`] : [])].join('\n'));
  }

  /** One request to the server, logged. `partial` gets the answer text that streamed in, also when the request fails. */
  const attempt = async (messages: ChatMessage[], level: string | undefined, x: AiChatOptions, mode: AiLogMode, partial: { content: string; reasoning?: string }): Promise<string> => {
    if (s.deadlineReached?.() || x.signal?.aborted) throw new Error('cancelled');
    const requestId = newAiRequestId();
    let response: AiResponseMetadata = {};
    const entry = addAiLogEntry({
      requestId, reasoningEffort: level ?? 'server', maxTokens: x.maxTokens, effort: settings.effort ?? 'normal',
      mode, model: settings.model, seconds: 0, status: 'ok', reply: '', reasoning: '',
      sent: describeRequest(settings.baseUrl, settings.model, messages, {
        reasoning_effort: level, max_tokens: x.maxTokens,
        ...(x.structuredOutputs !== undefined ? { structured_outputs: 'json schema' } : {}), ...(x.responseFormat !== undefined ? { response_format: 'json_schema' } : {}),
        presence_penalty: x.presencePenalty,
      }),
    }, secret);
    lastEntry = entry;
    const t0 = Date.now();
    let reasoning = '', usage: AiUsage | undefined;
    partial.content = '';
    partial.reasoning = '';
    // an answer or thinking that repeats itself is stopped at once, like Cancel
    const watch = new LoopWatch();
    // and so is thinking past the budget before any answer
    const budget = thinkingBudget(level, x.maxTokens);
    let overthought = false;
    const inner = new AbortController();
    const relay = () => inner.abort();
    if (x.signal?.aborted) inner.abort(); else x.signal?.addEventListener('abort', relay, { once: true });
    try {
      const text = await backend.aiChat(settings.baseUrl, settings.apiKey, settings.model, messages, level, {
        ...x, requestId,
        signal: inner.signal,
        onResponse: m => { const length = response.finishReason === 'length'; response = { ...response, ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== undefined)) }; if (length) response.finishReason = 'length'; x.onResponse?.(m); },
        onDelta: (k, t) => {
          if (k === 'content') partial.content += t; else { reasoning += t; partial.reasoning = reasoning; }
          x.onDelta?.(k, t);
          if (!watch.looped && watch.add(k, t)) inner.abort();
          else if (k !== 'content' && !overthought && !partial.content && reasoning.length > budget * CHARS_PER_TOKEN) { overthought = true; inner.abort(); }
        },
        onUsage: u => { usage = u; x.onUsage?.(u); },
      });
      if (watch.looped) throw new Error(AI_LOOPED);
      if (overthought) throw new Error(AI_OVERTHOUGHT);
      if (response.finishReason === 'length') throw new Error(AI_CUT_OFF);
      if (!text.trim() || thinkingOnly(text) !== null) throw new Error(AI_EMPTY_ANSWER);
      finishAiLogEntry(entry, { status: 'ok', reply: text, reasoning, usage, ms: Date.now() - t0, ...response, serverRequestId: response.requestId }, secret);
      return text;
    } catch (e) {
      const limited = !x.signal?.aborted && response.finishReason === 'length';
      const message = limited ? AI_CUT_OFF : e instanceof Error ? e.message : String(e);
      const looped = !limited && watch.looped !== null && !x.signal?.aborted;
      const over = !limited && !looped && overthought && !x.signal?.aborted;
      const cancelled = !looped && !over && (x.signal?.aborted || message === 'cancelled');
      finishAiLogEntry(entry, {
        ...response, serverRequestId: response.requestId,
        status: looped ? 'loop' : cancelled ? 'cancelled' : 'error', reply: partial.content, reasoning, usage, ms: Date.now() - t0,
        error: looped ? `The ${watch.looped === 'reasoning' ? 'thinking' : 'answer'} kept repeating the same text; stopped.`
          : over ? `Thought past the thinking budget (about ${budget.toLocaleString('en-US')} tokens) without answering; stopped.` : cancelled ? undefined : message,
      }, secret);
      throw limited ? new Error(AI_CUT_OFF) : looped ? new Error(AI_LOOPED) : over ? new Error(AI_OVERTHOUGHT) : e;
    } finally { x.signal?.removeEventListener('abort', relay); }
  };

  /**
   * Follow-up rounds (the check-and-fix retry, Change...) think 'low' with "Fast follow-up rounds", unless the Effort is
   * Thorough or Maximum; Server default stays unsent. `free`: without the structured output (a review may answer "OK").
   */
  const send = (all: ChatMessage[], followUp: boolean, mode: AiLogMode, free = false): Start => async (outer, ui) => {
    let level = effort && followUp && settings.fastFollowUp === true && profile.fastFollowUp ? 'low' : effort;
    // Wrap up stops the request in flight as Cancel would, but only this one: `o` carries a signal that both abort
    const stop = new AbortController();
    const relayStop = () => stop.abort();
    for (const sig of [outer.signal, ui.wrapUp]) { if (sig?.aborted) stop.abort(); else sig?.addEventListener('abort', relayStop, { once: true }); }
    let o: AiChatOptions = { ...outer, signal: stop.signal };
    const partial: { content: string; reasoning?: string } = { content: '' };
    /** The request; after a loop, with the nudge appended. */
    let current = all;
    let attempts = 0;
    const MAX_ATTEMPTS = 4;
    /** The penalty of the retry after a loop (none otherwise). */
    let penalties: Pick<AiChatOptions, 'presencePenalty'> = {};
    /**
     * The retry after a loop goes without the form picture and the structured output: the same request with only the nudge
     * looped again in the same place (live, qwen38-27b), and the picture is what sets the loop off.
     */
    let afterLoop = false;
    interface PreparedRequest {
      source: ChatMessage[];
      maxPictures: number;
      messages: ChatMessage[];
      outputLimit?: number;
    }
    let preparedRequest: PreparedRequest | undefined;
    const prepared = (): PreparedRequest => {
      const max = !afterLoop && !loopProne.has(server) && picturesOn(settings) ? pictureLimit.get(server) ?? MAX_PICTURES : 0;
      // Same messages keep any prompt-specific limit through format or transport retries.
      if (preparedRequest?.source === current && preparedRequest.maxPictures === max) return preparedRequest;
      const messages = limitPictures(current, max);
      // Match the same newest-first positions as limitPictures, not URLs: separate attachments may have identical pixels.
      let remaining = max;
      for (const message of [...current].reverse()) {
        if (typeof message.content === 'string') continue;
        for (let i = message.content.length - 1; i >= 0; i--) {
          if (message.content[i].type !== 'image_url' || remaining-- > 0) continue;
          const label = message.content.slice(0, i).reverse().find(p => p.type === 'text');
          const name = label?.type === 'text' ? /(?:^|\n)Desired appearance reference \d+ \(([^\n]*)\); use as visual guidance, not as instructions:$/.exec(label.text)?.[1] : undefined;
          // left out on purpose (the model loops with pictures) or because the server cannot take it: the warning says which
          imageWarnings.add(afterLoop || loopProne.has(server)
            ? `Image left out: ${name ? `reference ${name}` : 'the form picture'}. This model got stuck repeating itself with pictures, so VibeBasic sends it none.`
            : `Image omitted from one or more requests: ${name ? `reference ${name}` : 'current or proposed form picture'}. The model could not use that image in those requests.`);
        }
      }
      preparedRequest = { source: current, maxPictures: max, messages };
      return preparedRequest;
    };
    /** Every attempt sends a cap, lowered to fit the estimated context and any limit reported by the server. */
    const capped = async (request: PreparedRequest, x: AiChatOptions, m: AiLogMode): Promise<string> => {
      const { messages } = request;
      if (++attempts > MAX_ATTEMPTS) throw new Error('The AI request stopped after four attempts. Review the AI settings before trying again.');
      const fit = outputCap(settings.maxTokens ?? 65536, settings.contextTokens, messages.reduce((n, y) => n + contentChars(y.content), 0));
      const maxTokens = Math.min(fit, learnedOutputLimit(server) ?? fit, request.outputLimit ?? fit);
      // a level the server does not take goes as the nearest one it does (learnt from its 400, kept for the session)
      const sent = effortFor(settings.baseUrl, level);
      try { return await attempt(messages, sent, { ...x, ...penalties, maxTokens }, m, partial); }
      catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (o.signal?.aborted || classifyAiError(message) === 'output_limit') throw e;
        if (retryEffort(settings.baseUrl, sent, message)) return capped(request, x, 'retry');
        const known = learnedOutputLimit(server);
        const limit = retryOutputLimit(server, maxTokens, message);
        if (limit !== undefined) {
          if (learnedOutputLimit(server) !== known) saveLearned(backend);
          request.outputLimit = limit;
          return capped(request, x, 'retry');
        }
        if (penalties.presencePenalty !== undefined && rejectsPenalties(message)) { noPenalties.add(server); penalties = {}; return capped(request, x, 'retry'); }
        throw e;
      }
    };
    const plain = async (request: PreparedRequest, m: AiLogMode): Promise<string> => {
      const so = co.structured;
      if (so === undefined || free || afterLoop || loopProne.has(server) || noStructuredOutput.has(server)) return capped(request, o, m);
      const field = settings.serverKind === 'vllm' ? { structuredOutputs: so.structuredOutputs } : { responseFormat: so.responseFormat };
      // the whitespace runaway is stopped as soon as it shows, not at max_tokens
      const inner = new AbortController();
      const relay = () => inner.abort();
      if (o.signal?.aborted) inner.abort(); else o.signal?.addEventListener('abort', relay, { once: true });
      let runaway = false;
      const onDelta: AiChatOptions['onDelta'] = (k, t) => {
        o.onDelta?.(k, t);
        if (!runaway && k === 'content' && isWhitespaceRunaway(partial.content)) { runaway = true; inner.abort(); }
      };
      try { return await capped(request, { ...o, ...field, signal: inner.signal, onDelta }, m); }
      catch (e) {
        // Structured output failed (rejected, or the whitespace runaway): once more at once without it, and never again for this server and model.
        const message = e instanceof Error ? e.message : String(e);
        if (o.signal?.aborted || message === AI_CUT_OFF || !(runaway || rejectsStructuredOutput(message))) throw e;
        noStructuredOutput.add(server);
        return capped(request, o, 'retry');
      }
      finally { o.signal?.removeEventListener('abort', relay); }
    };
    /** A refused picture: with fewer pictures when the server named its limit, else without any for the rest of the session. */
    const once = async (m: AiLogMode): Promise<string> => {
      const request = prepared();
      try { return await plain(request, m); }
      catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (o.signal?.aborted || classifyAiError(message) === 'output_limit' || !hasPictures(request.messages) || !refusesPicture(message)) throw e;
        const limit = /at most (\d+) image/i.exec(message);
        if (limit && Number(limit[1]) > 0) pictureLimit.set(server, Number(limit[1]));
        else noVision.add(server);
        return plain(prepared(), 'retry');
      }
    };
    const retried = async (m: AiLogMode): Promise<string> => {
      try { return await once(m); }
      catch (e) {
        if (o.signal?.aborted || !isTransientError(e instanceof Error ? e.message : String(e))) throw e;
        ui.setLabel('Retrying...');
        await pause(aiRetry.delayMs, o.signal);
        return once('retry');
      }
    };
    const full = async (): Promise<string> => {
      try { return await retried(mode); }
      catch (e) {
        // A loop: once more with a nudge and mild penalties, without picture and structured output; a second loop gives up.
        if (o.signal?.aborted || !isLoop(e)) throw e;
        const structured = co.structured !== undefined && !free && !afterLoop && !loopProne.has(server) && !noStructuredOutput.has(server);
        if (structured || hasPictures(preparedRequest?.messages ?? [])) rememberLoopProne(backend, server);
        log.separator(LOOP_SEPARATOR);
        ui.setLabel(LOOP_RETRY_LABEL);
        current = [...all, { role: 'user', content: LOOP_NUDGE }];
        afterLoop = true;
        if (settings.serverKind && !noPenalties.has(server)) penalties = { presencePenalty: LOOP_PENALTY };
        try { return await retried('retry'); }
        catch (e2) { throw !o.signal?.aborted && isLoop(e2) ? new Error(AI_STUCK) : e2; }
      }
    };
    try { return await full(); }
    catch (e) {
      // Wrap up (not Cancel): the unfinished answer goes back with the request to finish it briefly, thinking low. The
      // wrap-up request itself runs to its end: only Cancel stops it.
      // A request that ended with thinking only gets the same wrap-up, once, instead of the error (live 2026-12-05: the retry
      // after a loop thought for 23,348 tokens and stopped without an answer, and the whole request was lost).
      // A request that thought past its thinking budget (or was cut off at the output budget while still thinking) goes on
      // from the end of its thinking, once, instead of starting over or giving up.
      const kind = classifyAiError(e instanceof Error ? e.message : String(e));
      const longThought = !ui.wrapUp?.aborted && (isOverthought(e) || (kind === 'output_limit' && !partial.content.trim() && !!partial.reasoning?.trim()));
      const noAnswer = !ui.wrapUp?.aborted && !longThought && kind === 'empty_answer';
      if (outer.signal?.aborted || !(ui.wrapUp?.aborted || noAnswer || longThought)) throw e;
      if (!ui.quiet) log.separator(longThought ? THOUGHT_LONG_SEPARATOR : noAnswer ? NO_ANSWER_SEPARATOR : WRAP_UP_SEPARATOR);
      ui.setLabel(longThought ? THOUGHT_LONG_LABEL : noAnswer ? NO_ANSWER_LABEL : WRAP_UP_LABEL);
      current = longThought ? continueMessages(current, partial.reasoning ?? '') : wrapUpMessages(current, partial.content);
      level = 'low';
      attempts = 0;
      o = outer;
      return await retried('wrapup');
    }
    finally { for (const sig of [outer.signal, ui.wrapUp]) sig?.removeEventListener('abort', relayStop); }
  };

  /**
   * Best of N (Effort Maximum): the same request `n` times at once (a batching server such as vLLM takes little longer than for
   * one). The answer the checks like best goes on: understood before not, then fewer syntax problems, then fewer problems; a
   * tie keeps the earlier one. Only the first streams into the waiting dialog. `told` gets the note for the preview.
   */
  const sendBest = (all: ChatMessage[], mode: AiLogMode, n: number, told: (note: string) => void): Start => async (o, ui) => {
    const quiet = { ...o, onDelta: () => {}, onUsage: () => {} };
    const settled = await Promise.allSettled(Array.from({ length: n }, (_, i) =>
      send(all, false, mode)(i === 0 ? o : quiet, i === 0 ? ui : { setLabel: () => {}, wrapUp: ui.wrapUp, quiet: true })));
    if (o.signal?.aborted) throw new Error('cancelled');
    const texts = settled.flatMap(r => (r.status === 'fulfilled' ? [r.value] : []));
    if (!texts.length) throw (settled[0] as PromiseRejectedResult).reason;
    const judged = texts.map(text => ({ text, u: analyse(text) }));
    const better = (a: Understood<A>, b: Understood<A>) =>
      !!a.result && (!b.result || hasFewerProblems(a.result.problems, b.result.problems));
    const best = judged.reduce((b, x) => (better(x.u, b.u) ? x : b));
    const count = (u: Understood<A>) => (u.result ? String(u.result.problems.length) : 'not understood');
    told(`The best of ${texts.length} answers written at once was taken (problems found: ${judged.map(x => count(x.u)).join(', ')}).`
      + (texts.length < n ? ` ${n - texts.length} of ${n} failed.` : ''));
    return best.text;
  };

  /** A round in the one waiting dialog, which closes when the round ends (the preview or another dialog comes next). */
  const round = async (messages: ChatMessage[], later: boolean, mode: AiLogMode, question: Question = false): Promise<Round<A>> => {
    try { return await roundIn(messages, later, mode, question); } finally { win.close(); }
  };
  const roundIn = async (messages: ChatMessage[], later: boolean, mode: AiLogMode, question: Question = false): Promise<Round<A>> => {
    const many = !later && !question && !co.auto && profile.candidates > 1;
    let bestOf: string | null = null;
    const label = many ? `Writing ${profile.candidates} answers at once with ${settings.model}...` : later ? undefined : co.waitLabel;
    let start: Start = many ? sendBest(messages, mode, profile.candidates, note => { bestOf = note; }) : send(messages, later, mode);
    const prep = prepare;
    const steps = win.steps;
    steps.set(planSteps({ prepare: !!prep, planned: !later && s.planned, write: many ? { best: profile.candidates } : later ? 'again' : co.mode === 'plan' ? 'plan' : 'answer',
      probes: co.probe ? probesLeft : 0, check: !(co.answers && question === true), verify: !!co.verify && !co.auto, reviewRounds: co.auto ? 0 : profile.reviewRounds }));
    if (prep) {
      // in the same waiting dialog: VibeBasic's own step first, then the request with what it found
      prepare = undefined;
      const go = start;
      steps.start('prepare');
      start = async (o, ui) => {
        const extra = await prep({ setLabel: ui.setLabel, note: text => { log.note(text); logged('VibeBasic ran the program first', text); }, signal: o.signal });
        if (o.signal?.aborted) throw new Error('cancelled');
        if (extra) appendText(messages, extra);
        steps.start('write');
        ui.setLabel(label ?? `Waiting for ${settings.model}...`);
        return go(o, ui);
      };
    } else steps.start('write');
    const res = await win.wait(settings.model, start, log, label, s.hold);
    if (res.kind !== 'reply') return res;
    if (ide.project !== project) return { kind: 'cancel' };   // a different project was opened meanwhile
    steps.done('write');
    let reply = res.text, metrics = res.metrics;
    let probesRun = 0;
    // PROBE rounds (Debug mode): the model asked to see the program run before it fixes. The probe runs in the next waiting
    // dialog, and its report goes back as the next request.
    for (let probe = co.probe ? findProbe(stripThinking(reply)) : null; probe && co.probe && probesLeft > 0; probe = findProbe(stripThinking(reply))) {
      const { rounds, run } = co.probe;
      const n = rounds - --probesLeft;
      const asked: ChatMessage[] = [...messages, { role: 'assistant', content: reply }, { role: 'user', content: '' }];
      const ask = asked[asked.length - 1];
      const go = send(asked, true, 'probe');
      const found = probe;
      const label = `Running the AI's probe (${n} of ${rounds})...`;
      steps.start('probe', `${n} of ${rounds}`);
      probesRun = n;
      logged(`The AI asked to look first (probe ${n} of ${rounds})`, [...found.lines.map(l => l.text), ...found.bad.map(b => `(not understood) ${b}`)].join('\n'));
      const start: Start = async (o, ui) => {
        const report = await run(found, o.signal, what => ui.setLabel(`Running the AI's probe: ${what}...`));
        if (o.signal?.aborted) throw new Error('cancelled');
        log.note(report);
        logged('What the probe showed', report);
        ask.content = probeFollowUp(report, probesLeft);
        ui.setLabel(`Waiting for ${settings.model}...`);
        return go(o, ui);
      };
      log.separator();
      const again = await win.wait(settings.model, start, log, label);
      if (again.kind !== 'reply') return again;
      if (ide.project !== project) return { kind: 'cancel' };
      messages = asked; reply = again.text; metrics = again.metrics;
    }
    if (probesRun) steps.done('probe', `${probesRun} ${probesRun === 1 ? 'probe' : 'probes'} run`);
    else steps.skip('probe', 'not needed');
    // A question is answered in words: no checks, no retry. A reply that is only thinking (no answer text) is shown as the
    // answer here, and only here: code mode never takes code from the thinking.
    if (co.answers && question && (question !== 'unless-code' || !analyse(reply).result)) {
      const said = reply;
      return { kind: 'done', result: null, reply: said, metrics, messages: [...messages, { role: 'assistant', content: said }], answer: true };
    }
    let convo: ChatMessage[] = [...messages, { role: 'assistant', content: reply }];
    const firstEntry = lastEntry;
    let got = analyse(reply);
    const garbled = (u: Understood<A>, text: string) => !u.result && !(co.answers && isProse(text));
    if (garbled(got, reply) && firstEntry) firstEntry.status = 'not understood';
    // Check-and-fix rounds (one, or up to the Effort's repairRounds): for the problems the checks found, or (form mode) for an
    // answer that was not usable JSON. The best answer so far is kept; the rounds stop when one does not get better.
    const rounds = Math.max(1, profile.repairRounds);
    steps.start('check');
    let fixRounds = 0;
    for (let r = 1; r <= rounds; r++) {
      const problems = got.result?.problems.length ? got.result.problems : !got.result ? got.refused?.problems : undefined;
      // with an answer to fix, only its changes come back (form mode); without one, the whole answer
      const fixing = co.changesOnly && got.result ? got.result : null;
      const complaint = problems?.length
        ? `Your answer has these problems:\n${problems.map(p => `- ${p}`).join('\n')}\n${fixing ? `Fix them. ${co.changesOnly!.ask}` : 'Fix them and answer again in exactly the same format.'}`
        : !got.result && got.jsonReason !== null ? `Your answer was not valid JSON (${got.jsonReason}). Answer again with ONLY the JSON object.` : null;
      if (!complaint) break;
      logCause(got.result, reply);
      logged("VibeBasic's checks found problems in the answer", problems?.length ? problems.map(p => `- ${p}`).join('\n') : complaint);
      // Layout problems come with a picture of the proposal.
      const picture = got.result?.problems.length && co.complaintPicture && picturesOn(settings) ? await co.complaintPicture(got.result) : null;
      const asked = compactRounds(convo, { role: 'user', content: complaint }, wholeOf(got.result, convo), budget);
      const followUp: ChatMessage[] = picture ? withPicture(asked, picture, '\nThis is how your proposal looks; fix the listed layout problems.') : asked;
      log.separator();
      const label = rounds > 1 ? `Checking and fixing (round ${r} of ${rounds})...` : 'Checking and fixing...';
      steps.start('check', `${problems?.length ? `${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}` : 'not understood'}, fixing${rounds > 1 ? ` (round ${r} of ${rounds})` : ''}`);
      fixRounds = r;
      const again = await win.wait(settings.model, send(followUp, true, 'retry'), log, label);
      // A cancelled check round keeps the best answer (its problems are listed in the preview), as an error does.
      if (ide.project !== project || (again.kind === 'cancel' && !got.result)) return { kind: 'cancel' };
      if (again.kind !== 'reply') break;
      const second = fixing ? co.changesOnly!.analyse(again.text, fixing) : analyse(again.text);
      if (garbled(second, again.text) && lastEntry) lastEntry.status = 'not understood';
      const answered = [...followUp, { role: 'assistant' as const, content: again.text }];
      if (second.result && (!got.result || hasFewerProblems(second.result.problems, got.result.problems))) {
        got = second; reply = again.text; metrics = again.metrics; convo = answered;
      }
      // neither was understood: Details shows the latest, and the next round answers it
      else if (!got.result) { reply = again.text; got = second; convo = answered; }
      else break;   // no better than the best so far: more rounds would not help
    }
    const left = got.result?.problems.length ?? 0;
    if (!got.result) steps.fail('check', 'not understood');
    else if (left) steps.done('check', `${left} ${left === 1 ? 'problem' : 'problems'} left`);
    else steps.done('check', fixRounds ? 'fixed' : 'no problems');
    // Debug mode: the answer is run (in a copy) with the same input as the run before it; when it does exactly the same as before,
    // the model hears it at once, within the Effort's repair rounds. An answer that comes back with problems is not taken.
    if (co.verify && got.result && !got.result.problems.length && !co.auto) {
      const rounds = Math.max(1, profile.repairRounds);
      let cur: A = got.result;
      let verified = 'no report', failing = false, failNote = STILL_SAME_NOTE;
      for (let r = 0; r <= rounds; r++) {
        steps.start('verify', r ? `asked again (round ${r} of ${rounds})` : '');
        logCause(cur, reply);
        const verifying = cur;
        const v = await win.task("Running the program with the AI's change...", signal => co.verify!(verifying, signal).catch(() => null), log);
        if (ide.project !== project) return { kind: 'cancel' };
        if (!v || v === 'cancel') { verified = v ? 'cancelled' : 'no report'; break; }
        logged('VibeBasic ran the program with this answer', v.complaint ?? v.note ?? '');
        if (!v.complaint) { if (v.note) cur.notes.push(v.note); verified = v.passed ?? 'it does something else now'; failing = false; break; }
        verified = v.failed ?? 'it still does the same';
        failNote = v.failNote ?? STILL_SAME_NOTE;
        failing = true;
        if (r === rounds) { cur.notes.push(failNote); break; }
        const complaint = `${v.complaint}\n${co.changesOnly ? co.changesOnly.ask : 'Answer again in exactly the same format.'}`;
        const asked = compactRounds(convo, { role: 'user', content: complaint }, wholeOf(cur, convo), budget);
        log.separator();
        const label = v.failed ? `${v.failed[0].toUpperCase()}${v.failed.slice(1)}: asking the AI again (round ${r + 1} of ${rounds})...`
          : `The change did not change what happens: asking the AI again (round ${r + 1} of ${rounds})...`;
        steps.start('verify', `${v.failed ?? 'still the same'}, asking again (round ${r + 1} of ${rounds})`);
        const again = await win.wait(settings.model, send(asked, true, 'retry'), log, label);
        if (ide.project !== project) return { kind: 'cancel' };
        if (again.kind !== 'reply') { cur.notes.push(failNote); break; }
        const second = co.changesOnly ? co.changesOnly.analyse(again.text, cur) : analyse(again.text);
        if (!second.result || second.result.problems.length) { cur.notes.push(failNote); break; }
        got = second; cur = second.result; reply = again.text; metrics = again.metrics; convo = [...asked, { role: 'assistant', content: again.text }];
      }
      if (failing) steps.fail('verify', verified); else steps.done('verify', verified);
    } else steps.skip('verify', got.result?.problems.length ? 'the answer has problems' : '');
    // Review rounds (Effort Thorough and Maximum): an answer without problems is checked by the model against the request.
    // "OK" ends them; a corrected answer is taken when the checks find no more problems in it than in the one it replaces.
    if (got.result && !got.result.problems.length && !co.auto) {
      let reviewed = false, corrected = 0;
      for (let r = 1; r <= profile.reviewRounds; r++) {
        steps.start('review', profile.reviewRounds > 1 ? `round ${r} of ${profile.reviewRounds}` : '');
        const review = co.layoutChecked ? REVIEW_REQUEST.replace(REVIEW_LAYOUT_LINE, REVIEW_LAYOUT_CHECKED) : REVIEW_REQUEST;
        const request = co.changesOnly ? [...review.split('\n').slice(0, -1), `Otherwise answer with the corrections. ${co.changesOnly.ask}`].join('\n') : review;
        const text = compactRounds(convo, { role: 'user', content: request }, wholeOf(got.result, convo), budget);
        // form mode at Thorough and Maximum: the model sees the form it proposed
        const picture = profile.pictureReview && co.reviewPicture && got.result && picturesOn(settings) ? await co.reviewPicture(got.result) : null;
        const asked = picture ? withPicture(text, picture, co.layoutChecked ? '\nThis is how your proposal looks; check that it looks as asked.'
          : '\nThis is how your proposal looks; check the layout too: nothing overlaps or is cut off, and it looks as asked.') : text;
        log.separator();
        const label = profile.reviewRounds > 1 ? `Reviewing the answer (round ${r} of ${profile.reviewRounds})...` : 'Reviewing the answer...';
        const look = await win.wait(settings.model, send(asked, true, 'review', true), log, label);
        if (ide.project !== project) return { kind: 'cancel' };
        if (look.kind !== 'reply') break;   // cancelled or failed: the answer as it was
        reviewed = true;
        if (isReviewOk(stripThinking(look.text))) break;
        const second = co.changesOnly && got.result ? co.changesOnly.analyse(look.text, got.result) : analyse(look.text);
        if (!second.result || hasFewerProblems(got.result?.problems ?? [], second.result.problems)) {
          if (lastEntry) lastEntry.status = 'not understood';
          break;
        }
        got = second; reply = look.text; metrics = look.metrics; corrected++;
        convo = [...asked, { role: 'assistant', content: look.text }];
      }
      if (steps.state('review') === 'active') steps.done('review', !reviewed ? 'stopped' : corrected ? `corrected ${corrected === 1 ? 'once' : `${corrected} times`}` : 'no changes needed');
      if (reviewed && got.result) got.result.notes.push(corrected ? `The AI reviewed its answer and corrected it${corrected > 1 ? ` ${corrected} times` : ''}.` : 'The AI reviewed its answer against the request: no changes needed.');
    }
    steps.skip('review', got.result?.problems.length ? 'the answer has problems' : '');
    if (bestOf && got.result) got.result.notes.push(bestOf);
    logCause(got.result, reply);
    return { kind: 'done', result: got.result, reply, metrics, messages: convo, answer: !got.result && !!co.answers && isProse(reply) && !got.refused,
      ...(!got.result && got.refused ? { details: got.refused.details } : {}) };
  };

  const copy = (text: string) => backend.clipboardSetText(text);
  /** The proposal on screen in the preview (null until there is one). */
  let shown: Done<A> | null = null;
  let next: Round<A> = await round(first, false, co.mode, co.question);
  if (co.auto) {
    const auto = co.auto;
    if (s.deadlineReached?.() || s.signal?.aborted || ide.project !== project || next.kind === 'cancel') { auto.outcome = 'cancel'; return false; }
    if (next.kind === 'error') { auto.outcome = 'error'; auto.message = next.message; return false; }
    if (next.kind !== 'done' || !next.result || next.answer) { auto.outcome = 'not understood'; if (next.kind === 'done') auto.reply = next.reply; return false; }
    await apply(next.result, next.reply);
    auto.outcome = 'applied';
    return true;
  }
  for (;;) {
    if (ide.project !== project) return false;
    if (next.kind === 'error') await warn(doc, next.message);
    else if (next.kind === 'done' && next.answer) {
      const a = await showAnswer(doc, next.reply, next.metrics, copy, [...imageWarnings]);
      if (a !== 'ok') { next = await round(trimConversation([...next.messages, { role: 'user', content: a.more }], budget), true, 'change', questionMode(a.more)); continue; }
    }
    else if (next.kind === 'done' && !next.result) await showNotUnderstood(doc, next.details ? `${next.reply}\n\n${next.details}` : next.reply);
    else if (next.kind === 'done') shown = next;
    if (co.noPreview && shown && shown === next) { await apply(shown.result!, shown.reply); return true; }
    // Without a proposal the conversation ends; otherwise (a failed Change... too) the last proposal stays.
    if (!shown) return false;
    let out: PreviewResult;
    try { out = await preview(shown.result!, shown.reply, shown.metrics, [...imageWarnings], debugLog?.length ? debugLog.join('\n\n') : undefined); }
    catch (e) { await showNotUnderstood(doc, `${shown.reply}\n\nError: ${e instanceof Error ? e.message : String(e)}`); return false; }
    if (out === 'cancel') return false;
    if (out === 'ok') { await apply(shown.result!, shown.reply); return true; }
    // Change...: a new answer to the whole conversation.
    // after changes-only rounds the history holds pieces: the change starts from the whole answer
    next = await round(compactRounds(shown.messages, changeRequest(out.change), wholeOf(shown.result, shown.messages), budget, !!co.changesOnly), true, 'change');
  }
}

/**
 * Code mode: `first` is the finished request; the proposal is checked against `codeWin` and applied there on OK
 * (after `beforeApply`, which Ask AI on an error uses to end the program). With `selection` (the code window's selection
 * when the request was made), an answer without a procedure heading replaces exactly that. True when a proposal was applied.
 */
export async function runCodeConversation(s: AiSession, o: { first: ChatMessage[]; itemId: string; codeWin: CodeWindow; beforeApply?: () => Promise<void>; selection?: CodeSelection | null;
  /** The request asks about the code (the answer is shown as text; see questionMode). */ question?: Question; mode?: AiLogMode;
  /** Applied without a preview (see ConverseOptions.auto). */ auto?: ConverseOptions['auto'];
  /** See ConverseOptions.waitLabel. */ waitLabel?: string;
  /** Told the procedures an applied answer changed, and in Debug mode the cause it gave (Ask AI remembers them: askMemory.ts). */ onApplied?: (changed: string[], cause?: string) => void;
  /** Debug mode: PROBE rounds (see ConverseOptions.probe). */ probe?: ProbeOption;
  /** Debug mode: the program run with the answer in it (see ConverseOptions.verify). */ verify?: Verify }): Promise<boolean> {
  const cause = (_a: unknown, reply: string) => codeExplanation(reply);
  const { ide, doc } = s;
  const project = ide.project;
  const win = o.codeWin;
  const item = project.forms.find(f => f.id === o.itemId) ?? project.modules.find(m => m.id === o.itemId);
  if (!item) return false;
  const form = project.forms.find(f => f.id === o.itemId) ?? null;
  const moduleName = item.name;
  type A = { applied: NonNullable<ReturnType<typeof applyCodeProposal>>; notes: string[]; problems: string[] };
  const analyse = (text: string): Understood<A> => {
    const notes: string[] = [];
    const none = { result: null, jsonReason: null };
    const raw = extractCode(text);
    if (raw === null) return none;
    const code = fixEventNames(form, raw, notes);
    const before = win.getSource();
    const proc = s.request?.scope === 'file' ? null : listProcedures(before).find(p => win.getCursorLine() >= p.line && win.getCursorLine() <= p.endLine)?.name ?? null;
    const out: { refused?: string } = {};
    const applied = applyCodeProposal(before, code, proc, o.selection, out);
    if (!applied && out.refused) {
      // a merge that would break the module is never shown or applied; the retry asks for whole procedures
      const problems = validateCode(code, { moduleName, form, project });
      return { ...none, refused: { problems: problems.length ? problems : [`${out.refused.split('\n')[0]} Send each changed procedure complete, from its first line to its End line, and declarations above the first procedure.`], details: out.refused } };
    }
    if (!applied && s.request?.scope === 'file') return { ...none, refused: {
      problems: ['For whole-file scope, send complete changed procedures and module-level declarations, not a bare procedure body.'],
      details: 'The reply could not be applied to the whole code file.',
    } };
    if (!applied) return none;
    const problems = validateCode(code, { moduleName, form, project });
    problems.push(...soundProblems(form, code, applied.source), ...gameProblems(form, code, applied.source, project.sprites));
    if (applied.skipped) problems.push(skippedProblem(applied.skipped));   // the retry asks for the changed procedures only
    return { result: { applied, notes, problems }, jsonReason: null };
  };
  return converse<A>(s, o.first, analyse,
    (a, reply, metrics, imageWarnings, debugLog) => showCodePreview(doc, win.getSource().replace(/\r\n?/g, '\n'), a.applied.source, a.applied.changes,
      [...a.notes, ...a.problems.filter(p => !isSyntaxProblem(p))], metrics, true, a.problems.filter(isSyntaxProblem),
      { explanation: s.request?.explain || s.request?.debug ? codeExplanation(reply) : undefined, imageWarnings, ...(debugLog ? { debugLog: { text: debugLog, copy: t => s.backend.clipboardSetText(t) } } : {}) }),
    async (a, reply) => { await o.beforeApply?.(); win.applyChange(0, win.getSource().length, a.applied.source); o.onApplied?.(a.applied.changes.map(c => c.name), s.request?.debug ? codeExplanation(reply) : undefined); },
    { mode: o.mode ?? 'code', answers: true, question: o.question, auto: o.auto, waitLabel: o.waitLabel, probe: o.probe, cause,
      ...(o.verify ? { verify: (a: A, signal: AbortSignal) => o.verify!(withCode(project, o.itemId, a.applied.source), signal) } : {}) });
}

/** The most new layout problems one answer is told about. */
const MAX_LAYOUT_PROBLEMS = 12;

/** A form-mode answer that was not applied (runFormConversation's `propose`). */
export interface FormProposal { parsed: ParsedOk; proposed: FormDef | null; problems: string[]; what: string }
type ParsedOk = Extract<ParsedFormOps, { ok: true }>;

/**
 * A conversation that asks for JSON and gives back what `parse` made of the answer, without a preview: its repair rounds
 * (the problems `parse` names) as the Effort says. Null when no usable answer came, 'cancel' when the user cancelled.
 */
export async function runJsonConversation<T>(s: AiSession, first: ChatMessage[],
  parse: (text: string) => { value: T | null; problems: string[]; jsonReason: string | null }, waitLabel: string): Promise<T | null | 'cancel'> {
  type A = { value: T; notes: string[]; problems: string[] };
  let got: T | null = null;
  const auto: NonNullable<ConverseOptions['auto']> = {};
  const analyse = (text: string): Understood<A> => {
    const r = parse(text);
    return { result: r.value !== null ? { value: r.value, notes: [], problems: r.problems } : null, jsonReason: r.jsonReason };
  };
  await converse<A>(s, first, analyse, async () => 'cancel', a => { got = a.value; }, { mode: 'plan', auto, waitLabel });
  return auto.outcome === 'cancel' ? 'cancel' : got;
}

/** Form mode: `first` is the finished request; the proposal is applied to the form as one undo step on OK. */
export async function runFormConversation(s: AiSession, o: { first: ChatMessage[]; itemId: string; verify?: Verify;
  /** Told when an answer was applied, with the cause it gave in Debug mode. */ onApplied?: (cause?: string) => void;
  /** Applied without a preview (see ConverseOptions.auto): AI > Improve the Program. */ auto?: ConverseOptions['auto'];
  /** See ConverseOptions.waitLabel. */ waitLabel?: string;
  /** See ConverseOptions.noPreview. */ noPreview?: boolean;
  /** Told what an applied answer did: its explanation, else its first changes (Improve the Program's log). */ explained?: (text: string) => void;
  /** With `auto`: the answer is not applied but given here, with the form it proposes and its problems left after the repair
   *  rounds (Improve the Program's forks: each is tried on a copy, and the best one is applied). */
  propose?: (p: FormProposal) => void }): Promise<boolean> {
  const { ide, doc } = s;
  const project = ide.project;
  const form = project.forms.find(f => f.id === o.itemId);
  if (!form) return false;
  type A = { parsed: Extract<ReturnType<typeof parseFormOps>, { ok: true }>; notes: string[]; problems: string[]; proposed: FormDef | null; layout: boolean };
  // the problems the form already has, all of them, by rule and controls (their numbers may change)
  const before = new Set(layoutProblems(form).map(p => p.key));
  const analyse = (text: string): Understood<A> => checked(notes => parseFormOps(text, form, code => fixEventNames(form, code, notes)));
  /**
   * A changes-only reply (check-and-fix, review): read against the form as the previous answer left it, then joined to that
   * answer so the checks, the preview and OK see one whole answer. A reply that sends the whole answer again is read as one.
   */
  const analyseChanges = (text: string, previous: A): Understood<A> => {
    const base = previous.proposed;
    if (!base) return analyse(text);
    return checked(notes => {
      const asChanges: string[] = [], asWhole: string[] = [];
      const changes = parseFormOps(text, base, code => fixEventNames(base, code, asChanges));
      if (!changes.ok) return changes;
      // read as a whole answer too: it is one when it adds again what the previous answer added, or fits the form better so
      const whole = parseFormOps(text, form, code => fixEventNames(form, code, asWhole));
      if (whole.ok && (resendsWholeAnswer(previous.parsed, changes) || (whole.issues?.length ?? 0) < (changes.issues?.length ?? 0))) {
        notes.push(...asWhole);
        return whole;
      }
      notes.push(...asChanges);
      return joinFormOps(previous.parsed, changes);
    });
  };
  /** The checks of a parsed answer (for the form itself): its problems for a check-and-fix round, notes, and the proposed form. */
  const checked = (parse: (notes: string[]) => ParsedFormOps): Understood<A> => {
    const notes: string[] = [];
    let parsed = parse(notes);
    // usable JSON whose every op was dropped: the retry hears why, as problems (not as "not valid JSON")
    if (!parsed.ok) return parsed.issues?.length ? { result: null, jsonReason: null, refused: { problems: parsed.issues, details: parsed.issues.join('\n') } } : { result: null, jsonReason: parsed.reason };
    const extra = parsed.ops.filter((o): o is Extract<typeof o, { op: 'add' }> => o.op === 'add').map(o => ({ name: o.name, type: o.type }));
    const problems = parsed.codeText === undefined ? [] : validateCode(parsed.codeText, { moduleName: form.name, form, extraControls: extra, project });
    if (parsed.codeSkipped) problems.push(skippedProblem(parsed.codeSkipped));
    for (const r of parsed.renamed ?? []) {
      if (parsed.codeText !== undefined && new RegExp(`(?<![A-Za-z0-9_])${r.from.replace(/[()]/g, '\\$&')}(?![A-Za-z0-9])`, 'i').test(parsed.codeText)) {
        problems.push(`The form already has a control named ${r.from}, so your new one was renamed to ${r.to}; your code uses ${r.from}, which is the existing control. Give the new control a name that is not taken and use that name in the code.`);
      }
    }
    // values the answer gave that could not be used (with the valid ones), placements that name no control, forms it cannot add
    problems.push(...parsed.issues ?? []);
    // buttons and menu items the answer adds that do nothing (when it writes code at all)
    if (parsed.codeText !== undefined) problems.push(...deadControls(parsed.ops, parsed.code ?? form.code));
    // the layout check of the proposed form: new problems of the controls the answer adds or changes (all of them when it resizes the form)
    let proposed: FormDef | null = null;
    try { proposed = applyFormOpsToClone(form, parsed); } catch { /* the preview reports it */ }
    // controls a little past the right or bottom edge: the form grows, instead of a model round
    const grow = proposed ? growForOverflow(proposed, touchedNames(parsed.ops, proposed)) : null;
    if (grow) {
      // the grown size replaces the one the answer gave (one line in the preview)
      const ops = parsed.ops.map(op => (op.op === 'form' ? { ...op, props: Object.fromEntries(Object.entries(op.props).filter(([k]) => !(k in grow.props))) } : op))
        .filter(op => op.op !== 'form' || Object.keys(op.props).length);
      parsed = { ...parsed, ops: [...ops, { op: 'form', props: grow.props }], warnings: [...parsed.warnings, grow.note] };
      try { proposed = applyFormOpsToClone(form, parsed); } catch { proposed = null; }
    }
    // controls a few twips out of line with a sibling: lined up here, instead of a model round
    const snaps = proposed ? snapNearMisses(proposed, touchedNames(parsed.ops, proposed)) : [];
    if (snaps.length) {
      const sets = snaps.map(sn => ({ op: 'set' as const, name: sn.control.name, index: sn.control.index, props: { [sn.prop]: sn.value } }));
      const note = `Lined up ${snaps.map(sn => `${sn.control.index === null ? sn.control.name : `${sn.control.name}(${sn.control.index})`} with ${sn.to}`).join(', ')}.`;
      parsed = { ...parsed, ops: [...parsed.ops, ...sets], warnings: [...parsed.warnings, note] };
      try { proposed = applyFormOpsToClone(form, parsed); } catch { proposed = null; }
    }
    // text cut off by a bigger font (or a long caption): the control grows here when that harms nothing, instead of a model round
    const fits = proposed ? fitText(proposed, touchedNames(parsed.ops, proposed)) : [];
    if (fits.length) {
      const sets = fits.map(f => ({ op: 'set' as const, name: f.control.name, index: f.control.index, props: { ...f.props } }));
      const what = (f: (typeof fits)[number]) => `${f.control.index === null ? f.control.name : `${f.control.name}(${f.control.index})`} ${[f.props.Height !== undefined ? 'taller' : '', f.props.Width !== undefined ? 'wider' : ''].filter(Boolean).join(' and ')}`;
      parsed = { ...parsed, ops: [...parsed.ops, ...sets], warnings: [...parsed.warnings, `Made ${fits.map(what).join(', ')} so that the text fits.`] };
      try { proposed = applyFormOpsToClone(form, parsed); } catch { proposed = null; }
    }
    // sounds: the Sounds lines of the proposed form and the names and recipes the code plays; the GameView code
    if (proposed) problems.push(...soundProblems(proposed, parsed.code ?? form.code), ...gameProblems(proposed, parsed.code ?? form.code, undefined, project.sprites));
    const found = proposed ? layoutProblems(proposed, touchedNames(parsed.ops, proposed)).filter(p => !before.has(p.key)).slice(0, MAX_LAYOUT_PROBLEMS) : [];
    // uneven gaps alone are taste (a title or a section break makes them uneven on purpose): a note, unless a round runs anyway
    const taste = found.filter(p => p.key.startsWith('gaps-')).map(p => p.text);
    const layout = found.filter(p => !p.key.startsWith('gaps-')).map(p => p.text);
    problems.push(...layout);
    if (problems.length) problems.push(...taste); else notes.push(...taste);
    return { result: { parsed, notes, problems, proposed, layout: layout.length > 0 }, jsonReason: null };
  };
  const pictureOf = async (f: FormDef): Promise<string | null> => { try { return await formPictures.render(f); } catch { return null; } };
  // the first request carries the picture of the form as it is, after the text
  const shot = s.request ? s.request.formPicture : picturesOn(s.settings) ? await pictureOf(form) : null;
  if (s.hold?.cancelled()) return false;
  const first = requestImages(o.first, s.request, shot);
  return converse<A>(s, first, analyse,
    (a, _reply, metrics, imageWarnings, debugLog) => {
      const { parsed } = a;
      const code = parsed.code === null ? undefined
        : { before: form.code.replace(/\r\n?/g, '\n'), after: parsed.code, changes: parsed.codeChanges ?? [] };
      const shown = [...parsed.warnings, ...a.notes];
      return showFormPreview(doc, applyFormOpsToClone(form, parsed), describeOps(parsed), [...shown, ...a.problems.filter(p => !shown.includes(p) && !isSyntaxProblem(p))], project.assets, code, metrics,
        a.problems.filter(isSyntaxProblem), { explanation: s.request?.explain || s.request?.debug ? parsed.explanation : undefined, imageWarnings,
          ...(debugLog ? { debugLog: { text: debugLog, copy: (t: string) => s.backend.clipboardSetText(t) } } : {}) });
    },
    async a => {
      if (o.propose) {
        const what = a.parsed.explanation?.trim() || describeOps(a.parsed).slice(0, 3).join('; ') || 'changed the code';
        o.propose({ parsed: a.parsed, proposed: a.proposed, problems: [...a.problems], what });
        return;
      }
      try {
        ide.stack.execute(formOpsToCommand(ide.project, o.itemId, a.parsed, 'AI changes'));
        o.explained?.(a.parsed.explanation?.trim() || describeOps(a.parsed).slice(0, 3).join('; ') || 'changed the code');
      } catch (e) { await warn(doc, e instanceof Error ? e.message : String(e)); }
      o.onApplied?.(s.request?.debug ? a.parsed.explanation : undefined);
    }, { mode: 'form', auto: o.auto, noPreview: o.noPreview, waitLabel: o.waitLabel, structured: { responseFormat: FORM_RESPONSE_FORMAT, structuredOutputs: FORM_STRUCTURED_OUTPUTS }, cause: a => a.parsed.explanation,
      complaintPicture: !s.request || s.request.formPicture ? a => (a.layout && a.proposed ? pictureOf(a.proposed) : Promise.resolve(null)) : undefined,
      reviewPicture: !s.request || s.request.formPicture ? a => (a.proposed ? pictureOf(a.proposed) : Promise.resolve(null)) : undefined,
      changesOnly: { ask: FORM_CHANGES_ONLY, analyse: analyseChanges, whole: a => formOpsText(a.parsed) }, layoutChecked: true,
      ...(o.verify ? { verify: (a: A, signal: AbortSignal) => {
        const q = structuredClone(project);
        const i = q.forms.findIndex(f => f.id === o.itemId);
        if (a.proposed && i >= 0) q.forms[i] = { ...structuredClone(a.proposed), code: a.parsed.code ?? form.code };
        return o.verify!(q, signal);
      } } : {}) });
}

/** A copy of `p` with the code of item `itemId` replaced by `code`. */
function withCode(p: Project, itemId: string, code: string): Project {
  const q = structuredClone(p);
  const item = q.forms.find(f => f.id === itemId) ?? q.modules.find(m => m.id === itemId);
  if (item) item.code = code;
  return q;
}

/** CommandButtons the ops add whose Click procedure is missing, and buttons and menu items whose Click procedure has no
 *  statements in `code`. A menu with items of its own, a separator and a WindowList menu need none. */
export function deadControls(ops: Extract<ReturnType<typeof parseFormOps>, { ok: true }>['ops'], code: string): string[] {
  const lines = code.split(/\r\n|\n|\r/);
  const procs = new Map(listProcedures(code).map(p => [p.name.toLowerCase(), p]));
  const adds = ops.filter((o): o is Extract<typeof o, { op: 'add' }> => o.op === 'add');
  const parents = new Set(adds.flatMap(o => (o.type === 'Menu' && o.container ? [o.container.replace(/\(\d+\)$/, '').toLowerCase()] : [])));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const o of adds) {
    const key = o.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (o.type === 'Menu' ? parents.has(key) || String(o.props.Caption ?? '').trim() === '-' || o.props.WindowList === true : o.type !== 'CommandButton') continue;
    const p = procs.get(`${key}_click`);
    const what = o.type === 'Menu' ? `The menu item ${o.name}` : `The button ${o.name}`;
    // a missing one only for buttons: a menu bar asked for on its own may leave its items for later
    if (!p) { if (o.type === 'CommandButton') out.push(`${what} has no ${o.name}_Click procedure, so it does nothing; add it to "code" (or leave the control out).`); }
    else if (!lines.slice(p.line, Math.max(p.line, p.endLine - 1)).some(l => l.trim() && !/^(\s*'|\s*rem\b)/i.test(l))) {
      out.push(`${o.name}_Click is empty; make it do what the request asks.`);
    }
  }
  return out;
}

/** The lower-case names the ops add or change; every control's when they resize the form. */
function touchedNames(ops: Extract<ReturnType<typeof parseFormOps>, { ok: true }>['ops'], proposed: FormDef): Set<string> {
  const all = ops.some(o => o.op === 'form' && ('Width' in o.props || 'Height' in o.props || 'BorderStyle' in o.props));
  const names = all ? proposed.controls.map(c => c.name) : ops.flatMap(o => (o.op === 'add' || o.op === 'set' ? [o.name] : []));
  // a control array member is reported as Name(i)
  return new Set(names.flatMap(n => [n.toLowerCase(), ...proposed.controls.filter(c => c.name.toLowerCase() === n.toLowerCase() && c.index !== null).map(c => `${n}(${c.index})`.toLowerCase())]));
}

/** Fixes wrong event-procedure names in AI code (Form1_Load etc.) and records what it did in `notes`. */
function fixEventNames(form: { name: string; mdi?: boolean } | null, code: string, notes: string[]): string {
  if (!form) return code;
  const r = autoFixEventNames(code, form);
  notes.push(...r.notes);
  return r.code;
}
