// The AI Wizard's "Try the program and fix run-time errors": once the wizard's form is applied, the program runs headless
// (RunSession with an inline host in a hidden box), gets a number, nothing and nonsense in each TextBox and a click on each
// CommandButton but the ones that close it. A run-time error goes the Ask AI on errors way (buildFixRequest with the failing
// line's values) and its fix is applied without a preview; then the program is tried again. At most `rounds` fixes, and all
// of them together are one undo step. Files and SaveSetting go to a scratch MemoryFs, databases to SQLite in memory;
// network, serial ports, printing and the file dialogs are not used. MsgBox and InputBox are answered at once.
import type { Backend } from '../backend/backend';
import type { CodeWindow } from '../ide/codeWindow';
import type { IdeState } from '../ide/ideState';
import { MemoryFs } from '../lang/fileio/memoryFs';
import { compositeCmd, setCodeCmd } from '../model/commands';
import type { ControlDef, Project } from '../model/types';
import type { FileDialogRequest } from '../run/commonDialog';
import { InlineFormHost } from '../run/inlineFormHost';
import { RunSession } from '../run/session';
import { messageBox98 } from '../ui98/dialogs';
import { type ErrorToFix, holdDialog, runCodeConversation } from './askDialog';
import { buildFixRequest, lineOperands } from './context';
import type { AiSettings } from './settings';

/** How the program did when it was tried. `blocked`: it used something the trial leaves out (network, a database ...). */
export type Trial = { kind: 'ok' } | { kind: 'error'; fix: ErrorToFix; where: string } | { kind: 'blocked'; what: string } | { kind: 'cancel' };

export const RUN_AND_FIX_ROUNDS = 3;
/** What goes into every TextBox, one after the other (each followed by a click on every button). */
export const TRY_VALUES: readonly string[] = ['12', '', 'abc'];
const APP_PATH = '/app';
/** Buttons a try never clicks (they close the program or throw work away). */
const CLOSING = /exit|close|quit|cancel|avslutt|lukk|avbryt|slett alt/i;

const caption = (c: ControlDef) => String(c.props.Caption ?? '').replace(/&/g, '');
const ref = (c: ControlDef) => (c.index === null || c.index === undefined ? c.name : `${c.name}(${c.index})`);

/**
 * The backend a try runs with: files and settings in `fs`, each database a SQLite database in memory, the clipboard its own
 * copy; what only reads (platform, system information) passes through. Anything else is refused and named in `blocked`.
 */
export function sandboxBackend(base: Backend, fs: MemoryFs): { backend: Backend; blocked(): string | null } {
  let blocked: string | null = null;
  let clip = '';
  const tag = Math.random().toString(36).slice(2, 8);
  const dbs = new Map<string, string>();
  const memoryDb = (path: string) => {
    let uri = dbs.get(path.toLowerCase());
    if (!uri) { uri = `file:vbtry-${tag}-${dbs.size + 1}?mode=memory&cache=shared`; dbs.set(path.toLowerCase(), uri); }
    return uri;
  };
  const refuse = (what: string) => { blocked ??= what; return Promise.reject(new Error(`5|${what} is not used while the AI Wizard tries the program`)); };
  const PASS = new Set(['platform', 'sysInfo', 'environment', 'commandLine', 'prevInstance', 'getAppDir', 'getAppName', 'listVolumes',
    'dbQuery', 'dbExecute', 'dbClose', 'dbReset', 'dbBeginTrans', 'dbCommitTrans', 'dbRollbackTrans']);
  const own: Record<string, (...a: never[]) => unknown> = {
    listDir: (p: string) => fs.listDir(p),
    dbOpen: (p: string) => base.dbOpen(memoryDb(p)).catch(() => refuse('A database')),
    clipboardGetText: () => Promise.resolve(clip),
    clipboardSetText: (t: string) => { clip = t; return Promise.resolve(); },
    onSocketEvent: () => () => {}, onCommEvent: () => () => {},
    netReset: () => Promise.resolve(), commReset: () => Promise.resolve(), logEvent: () => Promise.resolve(),
    printerList: () => Promise.resolve([]),
  };
  const backend = new Proxy(base, {
    get(t, k: string | symbol) {
      const v = (t as unknown as Record<string | symbol, unknown>)[k];
      if (typeof k !== 'string') return v;
      if (k in own) return own[k];
      const f = (fs as unknown as Record<string, unknown>)[k];
      if (/^(fio|fs|setting)/.test(k) && typeof f === 'function') return (f as (...a: unknown[]) => unknown).bind(fs);
      if (typeof v !== 'function') return v;
      if (PASS.has(k)) return (v as (...a: unknown[]) => unknown).bind(t);
      const what = /^(inet|sock|net)/.test(k) ? 'The network' : /^comm/.test(k) ? 'A serial port' : /print/i.test(k) ? 'The printer' : `The IDE (${k})`;
      return () => refuse(what);
    },
  }) as Backend;
  return { backend, blocked: () => blocked };
}

/** MsgBox gets its first button, InputBox nothing, the common dialogs Cancel; a run-time error breaks (for its values). */
class TryHost extends InlineFormHost {
  override messageBox(o: { buttons: number }): Promise<number> { return Promise.resolve([1, 1, 3, 6, 6, 4][o.buttons & 7] ?? 1); }
  override inputBox(): Promise<string> { return Promise.resolve(''); }
  override fileDialog(_o: FileDialogRequest): Promise<null> { return Promise.resolve(null); }
  override colorDialog(): Promise<null> { return Promise.resolve(null); }
  override fontDialog(): Promise<null> { return Promise.resolve(null); }
  override printerDialog(): Promise<null> { return Promise.resolve(null); }
  override printPages(): Promise<void> { return Promise.resolve(); }
  override runtimeErrorBox(): Promise<'debug'> { return Promise.resolve('debug'); }
}

const settle = async (ms: number): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, ms));
};

/** Runs `project` once in a hidden box and pokes its startup form (see the top of this file). */
export async function tryProgram(project: Project, base: Backend, doc: Document, o: { signal?: AbortSignal; values?: readonly string[]; pauseMs?: number } = {}): Promise<Trial> {
  const p = structuredClone(project);
  const pause = o.pauseMs ?? 60;
  const fs = new MemoryFs();
  fs.mkdirs(APP_PATH);
  const sandbox = sandboxBackend(base, fs);
  const box = doc.body.appendChild(doc.createElement('div'));
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:-30000px;top:0;width:2000px;height:1500px;overflow:hidden;pointer-events:none';
  let found: ErrorToFix | null = null;
  let ended = false;
  const items = [...p.forms, ...p.modules];
  const session: RunSession = new RunSession(p, new TryHost(box, sandbox.backend), {
    debugPrint: () => {}, onEnded: () => { ended = true; }, appPath: APP_PATH,
    readFile: async () => { throw new Error('ENOENT'); },
    onBreak: async info => {
      const e = info.error;
      const item = items.find(x => x.name.toLowerCase() === info.at.moduleName?.toLowerCase());
      if (info.reason === 'error' && e && item && !found) {
        const fix: ErrorToFix = { itemId: item.id, vars: [],
          error: { number: e.number, description: e.description, compile: e.compile, line: info.at.line, procName: info.at.procName || null } };
        if (!e.compile) {
          fix.vars = session.variables();
          const text = item.code.split(/\r\n|\n|\r/)[info.at.line - 1] ?? '';
          const values: string[] = [];
          for (const x of text.trim() ? lineOperands(text) : []) {
            let tip: string | null = null;
            try { tip = session.program.debug.dataTip(x); } catch { /* not readable */ }
            if (tip) values.push(tip.length > 200 ? `${tip.slice(0, 197)}...` : tip);
          }
          fix.lineValues = values;
        }
        found = fix;
      }
      return 'end';
    },
  }, 'ide');
  const result = (where: string): Trial | null => {
    if (o.signal?.aborted) return { kind: 'cancel' };
    const what = sandbox.blocked();
    if (found) return what ? { kind: 'blocked', what } : { kind: 'error', fix: found, where };
    return null;
  };
  try {
    try { await session.start(); } catch { /* the error, if any, came through onBreak */ }
    await settle(pause);
    const started = result('when the program started');
    if (started) return started;
    const form = p.forms.find(f => f.name.toLowerCase() === p.startupForm.toLowerCase()) ?? p.forms[0];
    if (!form) return { kind: 'ok' };
    const boxes = form.controls.filter(c => c.type === 'TextBox');
    const buttons = form.controls.filter(c => c.type === 'CommandButton' && !CLOSING.test(`${caption(c)} ${c.name}`));
    for (const v of o.values ?? TRY_VALUES) {
      const typed = `with ${JSON.stringify(v)} typed into ${boxes.length ? 'every text box' : 'nothing'}`;
      for (const b of boxes) {
        if (ended) return result(typed) ?? { kind: 'ok' };
        try { await session.immediate(`${form.name}.${ref(b)}.Text = "${v}"`); } catch { /* the form is gone */ }
        await settle(0);
        const r = result(`${typed}`);
        if (r) return r;
      }
      for (const b of buttons) {
        if (ended) return result(typed) ?? { kind: 'ok' };
        const el = box.querySelector<HTMLElement>(`[data-control-id="${b.id}"]`);
        const target = el?.querySelector<HTMLElement>('button, input') ?? el;
        if (target) target.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
        else await session.fire(form.name, `${ref(b).replace(/\(.*$/, '')}_Click`, []).catch(() => {});
        await settle(pause);
        const r = result(`${typed}, then clicking ${caption(b) || b.name}`);
        if (r) return r;
      }
    }
    return result('') ?? { kind: 'ok' };
  } finally {
    try { if (session.state !== 'ended') session.end(); } catch { /* gone */ }
    try { (session.formHost as { dispose?: () => unknown }).dispose?.(); } catch { /* gone */ }
    box.remove();
  }
}

export interface RunAndFixResult {
  outcome: 'ok' | 'still failing' | 'blocked' | 'cancel' | 'gave up';
  /** Fixes applied (one undo step). */
  fixed: number;
  /** The error still there, the AI's error or what was blocked. */
  detail?: string;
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

/** The loop: try, fix, try again; at most `rounds` fixes. A progress dialog with Cancel shows each step. */
export async function runAndFix(ide: IdeState, backend: Backend, settings: AiSettings, doc: Document,
  o: { rounds?: number; trial?: typeof tryProgram } = {}): Promise<RunAndFixResult> {
  const rounds = o.rounds ?? RUN_AND_FIX_ROUNDS;
  const trial = o.trial ?? tryProgram;
  const project = ide.project;
  const before = new Map<string, string>();   // itemId -> its code before the first fix
  const itemOf = (id: string) => project.forms.find(f => f.id === id) ?? project.modules.find(m => m.id === id);
  let fixed = 0;
  try {
    for (let round = 0; ; round++) {
      const hold = holdDialog(doc, round === 0 ? 'Trying the program...' : `Trying the program again (fix ${round} of ${rounds})...`);
      const stop = new AbortController();
      void hold.result.then(r => { if (r === 'cancel') stop.abort(); });
      let t: Trial;
      try { t = await trial(project, backend, doc, { signal: stop.signal }); }
      catch (e) { hold.close(); return { outcome: 'gave up', fixed, detail: e instanceof Error ? e.message : String(e) }; }
      if (hold.cancelled() || t.kind === 'cancel' || ide.project !== project) { hold.close(); return { outcome: 'cancel', fixed }; }
      if (t.kind === 'ok') { hold.close(); return { outcome: 'ok', fixed }; }
      if (t.kind === 'blocked') { hold.close(); return { outcome: 'blocked', fixed, detail: t.what }; }
      if (round >= rounds) { hold.close(); return { outcome: 'still failing', fixed, detail: describe(t) }; }
      const item = itemOf(t.fix.itemId);
      if (!item) { hold.close(); return { outcome: 'gave up', fixed, detail: describe(t) }; }
      if (!before.has(item.id)) before.set(item.id, item.code);
      const first = (() => {
        try { return buildFixRequest(project, item.id, t.fix.error, t.fix.vars, { contextTokens: settings.contextTokens, lineValues: t.fix.lineValues }); } catch { return null; }
      })();
      if (!first) { hold.close(); return { outcome: 'gave up', fixed, detail: describe(t) }; }
      first[first.length - 1].content += `\n\nThe error happened when the program was tried ${t.where}.`;
      const auto: NonNullable<Parameters<typeof runCodeConversation>[1]['auto']> = {};
      try { await runCodeConversation({ ide, backend, settings, doc, hold }, { first, itemId: item.id, codeWin: codeOf(item, t.fix.error.line), mode: 'fix', auto }); }
      finally { hold.close(); }
      if (auto.outcome === 'cancel') return { outcome: 'cancel', fixed };
      if (auto.outcome !== 'applied') return { outcome: 'gave up', fixed, detail: auto.message ?? describe(t) };
      fixed++;
    }
  } finally {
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

/** runAndFix, then a word to the user when there is something to say. */
export async function runAndFixAndReport(ide: IdeState, backend: Backend, settings: AiSettings, doc: Document): Promise<void> {
  const r = await runAndFix(ide, backend, settings, doc);
  const fixes = r.fixed === 1 ? 'one run-time error' : `${r.fixed} run-time errors`;
  const undo = r.fixed ? ' (Edit > Undo takes the fixes back)' : '';
  const say = (prompt: string, buttons: number) => messageBox98(doc, { prompt, title: 'AI Wizard', buttons });
  if (r.outcome === 'ok' && r.fixed) await say(`The program was tried and ${fixes} fixed${undo}.`, 64);
  else if (r.outcome === 'still failing') await say(`The program was tried and ${r.fixed ? `${fixes} fixed${undo}, but it` : 'it'} still stops:\n\n${r.detail}\n\nRun it (F5) and use Ask AI on the error.`, 48);
  else if (r.outcome === 'gave up') await say(`The program was tried and stopped with an error the AI could not fix${r.fixed ? ` (${fixes} fixed${undo})` : ''}:\n\n${r.detail ?? ''}`, 48);
}
