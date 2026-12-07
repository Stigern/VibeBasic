// A hidden run of a copy of the project (RunSession with an inline host in a box off screen), for the AI Wizard's try-and-fix
// (runAndFix.ts) and Ask AI's game probe (gameProbe.ts). Files and SaveSetting go to a scratch MemoryFs, databases to SQLite in
// memory; network, serial ports, printing and the file dialogs are not used. MsgBox and InputBox are answered at once.
import type { Backend } from '../backend/backend';
import { MemoryFs } from '../lang/fileio/memoryFs';
import { winPaths } from '../platform';
import type { Project } from '../model/types';
import type { FileDialogRequest } from '../run/commonDialog';
import { InlineFormHost } from '../run/inlineFormHost';
import { RunSession } from '../run/session';
import { VBSyntaxError } from '../lang/errors';
import { listProcedures } from '../model/procedures';
import type { ErrorToFix } from './askDialog';
import { lineOperands } from './context';

/** The program's folder in a try, in the memory file system. */
const APP_DIR = '/app';
/** App.Path in a try: on Windows a Windows path, so that `App.Path & "\file"` resolves as it does in a real run. */
const appPath = () => (winPaths() ? 'C:\\app' : APP_DIR);
/**
 * A path as the memory file system keeps it: a Windows path (C:\app\x.sav, as the runtime resolves it on Windows) as the
 * POSIX path /app/x.sav. Live 2026-12-05: on Windows every App.Path & "\save.dat" in a try failed with error 76.
 */
export const sandboxPath = (p: string): string => p.replace(/^[A-Za-z]:/, '').replace(/\\/g, '/') || '/';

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
    listDir: (p: string) => fs.listDir(sandboxPath(p)),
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
      // the file calls' paths (every string argument of fioOpen and fs*) as the memory file system keeps them
      if (/^(fioOpen|fs)/.test(k) && typeof f === 'function') return (...a: unknown[]) => (f as (...a: unknown[]) => unknown).apply(fs, a.map(x => (typeof x === 'string' ? sandboxPath(x) : x)));
      if (/^(fio|setting)/.test(k) && typeof f === 'function') return (f as (...a: unknown[]) => unknown).bind(fs);
      if (typeof v !== 'function') return v;
      if (PASS.has(k)) return (v as (...a: unknown[]) => unknown).bind(t);
      const what = /^(inet|sock|net)/.test(k) ? 'The network' : /^comm/.test(k) ? 'A serial port' : /print/i.test(k) ? 'The printer' : `The IDE (${k})`;
      return () => refuse(what);
    },
  }) as Backend;
  return { backend, blocked: () => blocked };
}

/** MsgBox gets its first button, InputBox nothing, the common dialogs Cancel; a run-time error breaks (for its values). */
export class TryHost extends InlineFormHost {
  /** The texts of the message boxes the program showed (the test cases look for them). */
  readonly messages: string[] = [];
  override messageBox(o: { prompt: string; buttons: number }): Promise<number> { this.messages.push(o.prompt); return Promise.resolve([1, 1, 3, 6, 6, 4][o.buttons & 7] ?? 1); }
  override inputBox(): Promise<string> { return Promise.resolve(''); }
  override fileDialog(_o: FileDialogRequest): Promise<null> { return Promise.resolve(null); }
  override colorDialog(): Promise<null> { return Promise.resolve(null); }
  override fontDialog(): Promise<null> { return Promise.resolve(null); }
  override printerDialog(): Promise<null> { return Promise.resolve(null); }
  override printPages(): Promise<void> { return Promise.resolve(); }
  override runtimeErrorBox(): Promise<'debug'> { return Promise.resolve('debug'); }
}

export const settle = async (ms: number): Promise<void> => {
  for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, ms));
};

/** A hidden run of a copy of the project: its session, the first error, what the sandbox refused, the MsgBox texts. */
export interface TryRun {
  session: RunSession; box: HTMLElement; form: Project['forms'][number] | undefined; messages: string[];
  found(): ErrorToFix | null; ended(): boolean; blocked(): string | null; dispose(): void;
}
/** `onPrint`: told each Debug.Print line (the game probe shows them to the AI). */
export function openTry(project: Project, base: Backend, doc: Document, o: { onPrint?: (text: string) => void; signal?: AbortSignal } = {}): TryRun {
  const p = structuredClone(project);
  const fs = new MemoryFs();
  fs.mkdirs(APP_DIR);
  const sandbox = sandboxBackend(base, fs);
  const box = doc.body.appendChild(doc.createElement('div'));
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;left:-30000px;top:0;width:2000px;height:1500px;overflow:hidden;pointer-events:none';
  let found: ErrorToFix | null = null;
  let ended = false;
  const items = [...p.forms, ...p.modules];
  const host = new TryHost(box, sandbox.backend);
  const open = (proj: Project): RunSession => new RunSession(proj, host, {
    debugPrint: text => { o.onPrint?.(text); }, onEnded: () => { ended = true; }, appPath: appPath(), silent: true,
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
  let session: RunSession;
  try {
    session = open(p);
  } catch (e) {
    // a compile error found before the run (an event procedure with the wrong parameters ...): that is the error found, and the
    // try goes on with the forms but no code, so the callers' steps (start, Immediate, clicks) find nothing to do
    if (!(e instanceof VBSyntaxError)) throw e;
    const item = items.find(x => x.name.toLowerCase() === e.moduleName?.toLowerCase());
    if (item) {
      const procName = listProcedures(item.code).find(x => e.line >= x.line && e.line <= x.endLine)?.name ?? null;
      found = { itemId: item.id, vars: [], error: { number: 0, description: e.message, compile: true, line: e.line, procName } };
    }
    ended = true;
    const empty = structuredClone(p);
    for (const x of [...empty.forms, ...empty.modules]) x.code = '';
    empty.subMain = false;
    session = open(empty);
  }
  const stop = () => { if (!session.ended) session.end(); };
  o.signal?.addEventListener('abort', stop, { once: true });
  return {
    session, box, messages: host.messages,
    form: p.forms.find(f => f.name.toLowerCase() === p.startupForm.toLowerCase()) ?? p.forms[0],
    found: () => found, ended: () => ended, blocked: () => sandbox.blocked(),
    dispose: () => {
      o.signal?.removeEventListener('abort', stop);
      try { stop(); } catch { /* gone */ }
      try { (session.formHost as { dispose?: () => unknown }).dispose?.(); } catch { /* gone */ }
      box.remove();
    },
  };
}
