// The compile errors VB6 finds in a whole program before it runs, beyond syntax: a variable of another type passed to a
// typed ByRef parameter, an array or record passed in its own parentheses, New of anything but a class (a class module
// or a built-in class such as Collection), LSet / RSet of a record, RaiseEvent of an event the module does not declare, and an
// event procedure (`Command1_Click`) whose parameters do not match its event. The interpreter raises the same errors when the
// statement runs (exec.ts bindParams, eval.ts bindArgs and objectFactory, exec.ts execStringStmt); this pass finds them all at once, before the program starts (Program) and in
// AI code (src/ai/validate.ts).
//
// Every rule stays silent when it is not sure: a name it cannot resolve to a declared variable, a callee that may be
// something else than a procedure, a type it does not know.
import { argNames, argumentIndex, gfxExprs, type Expr, type MissingArg, type ModuleAst, type Param, type PrintItem, type ProcDecl, type Stmt, type VarDecl, type VBTypeName } from './ast';
import { BUILTIN_CLASSES } from './builtins';
import { TYPE_KEYWORDS } from './parseStatements';

export interface CheckModule {
  name: string; kind: 'form' | 'module' | 'class'; ast: ModuleAst;
  /**
   * The event procedures the module's objects have (a form's own events and its controls'), by lower-case procedure name
   * (`command1_click`), with the parameters the event passes (`Index As Integer, ...` included for a control array).
   */
  eventParams?: ReadonlyMap<string, string>;
}

interface SigParam { text: string; type?: VBTypeName }
const INDEX_PARAM: SigParam = { text: 'Index As Integer', type: 'Integer' };

/** 'KeyCode As Integer, Shift As Integer' (the registry's parameter list) -> the parameters, with the type when it is a plain type. */
function signature(params: string): SigParam[] {
  return params.split(',').map(t => t.trim()).filter(Boolean).map(text => {
    const m = /\bAs\s+(\w+)$/i.exec(text);
    return { text, type: m ? TYPE_KEYWORDS[m[1].toLowerCase()] : undefined };
  });
}

/**
 * "Form_KeyPress needs (KeyAscii As Integer)." when the declared parameters differ from what the event passes in
 * number, or in a type that is declared; names may differ. `array` is undefined when it is not known whether the
 * control is an array: both forms are then accepted; true puts `Index As Integer` first.
 */
export function signatureProblem(procName: string, declared: Param[], params: string, array: boolean | undefined): string | null {
  const base = signature(params);
  const fits = (expected: SigParam[]) => declared.length === expected.length && declared.every((p, i) =>
    typeof p.type !== 'string' || expected[i].type === undefined || p.type === expected[i].type);
  const options = array === undefined ? [base, [INDEX_PARAM, ...base]] : [array ? [INDEX_PARAM, ...base] : base];
  if (options.some(fits)) return null;
  return `${procName} needs (${options[options.length - 1].map(p => p.text).join(', ')}).`;
}

/** VB6's compile error for an event procedure declared with other parameters than its event passes. */
export const EVENT_MISMATCH = 'Procedure declaration does not match description of event or procedure having the same name';

export interface CompileProblem {
  module: string;
  line: number;
  /** VB6's text ("ByRef argument type mismatch"), as the interpreter raises it. */
  message: string;
  /** The message with what to do about it, for the AI ("... pass (total) or declare total As Integer."). */
  hint: string;
}

export interface CompileCheckOptions {
  /** Which procedures to check (default: all of them). */
  only?: (module: CheckModule, proc: ProcDecl) => boolean;
  /** Which module-level declarations to check (default: all of them; none when `only` is given). */
  onlyDecls?: (module: CheckModule, decl: VarDecl) => boolean;
  /** Names whose declaration in the procedure is not known (an AI code body without its Sub): not resolved. */
  unknownLocals?: (module: CheckModule, proc: ProcDecl) => ReadonlySet<string>;
}

const lc = (s: string) => s.toLowerCase();

/** A variable as the rules need it: its resolved type and whether it is an array. */
interface VarInfo { type: VBTypeName; isArray: boolean }
/** What a name resolves to: a variable, a procedure, or something the rules leave alone (a constant, an unknown name). */
type Resolved = { var: VarInfo } | { proc: ProcDecl; module: CheckModule } | null;

const SCALARS = new Set<VBTypeName>(['Integer', 'Long', 'Single', 'Double', 'Currency', 'String', 'Boolean', 'Variant', 'Date', 'Byte']);

const typeText = (t: VBTypeName): string => (typeof t === 'string' ? t : 'userType' in t ? t.userType : t.objectType);

function sameType(a: VBTypeName, b: VBTypeName): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b;
  if ('userType' in a && 'userType' in b) return lc(a.userType) === lc(b.userType);
  if ('objectType' in a && 'objectType' in b) return lc(a.objectType) === lc(b.objectType);
  return false;
}

/** The message for `New T`, null when T can be made: a class module or form of the project (`newable`), a built-in class.
 *  Matches eval.ts objectFactory. */
export function newProblem(t: VBTypeName, newable: ReadonlySet<string>): { message: string; hint: string } | null {
  if (typeof t === 'string' || 'userType' in t) return { message: 'Invalid use of New keyword', hint: 'Invalid use of New keyword' };
  const n = lc(t.objectType);
  if (newable.has(n) || BUILTIN_CLASSES.has(n)) return null;
  return { message: 'User-defined type not defined', hint: `User-defined type not defined: New ${t.objectType}. New makes an object of a class module or form of the project or a built-in class (Collection, Dictionary, ADODB.Recordset ...).` };
}

export function compileProblems(modules: CheckModule[], opts: CompileCheckOptions = {}): CompileProblem[] {
  const out: CompileProblem[] = [];
  const std = modules.filter(m => m.kind === 'module');
  const classes = new Set(modules.filter(m => m.kind === 'class').map(m => lc(m.name)));
  type DeclaredType = 'record' | 'enum';
  const localTypes = new Map<CheckModule, Map<string, DeclaredType>>();
  const projectTypes = new Map<string, DeclaredType>();
  for (const m of [...std, ...modules.filter(m => m.kind !== 'module')]) {
    const own = new Map<string, DeclaredType>();
    for (const d of m.ast.enums) own.set(lc(d.name), 'enum');
    for (const d of m.ast.types) own.set(lc(d.name), 'record');
    localTypes.set(m, own);
    for (const [name, type] of own) if (!projectTypes.has(name)) projectTypes.set(name, type);
  }

  /** A type as the interpreter resolves it: a name of a Type is a record, of an Enum a Long (program.ts resolveType). */
  const resolveType = (t: VBTypeName | undefined, m: CheckModule): VBTypeName => {
    if (t === undefined) return 'Variant';
    if (typeof t === 'string' || 'userType' in t) return t;
    const k = lc(t.objectType);
    const type = localTypes.get(m)?.get(k) ?? projectTypes.get(k);
    if (type === 'record') return { userType: t.objectType };
    if (type === 'enum') return 'Long';
    return t;
  };
  /** Type and array-ness the rules can compare: scalars and records; null for objects and unknown types. */
  const comparable = (t: VBTypeName): boolean => SCALARS.has(t) || (typeof t === 'object' && 'userType' in t);

  /** Public procedures and variables of the standard modules, by lower-case name; null when two modules have one. */
  const globalProcs = new Map<string, { proc: ProcDecl; module: CheckModule } | null>();
  const globalVars = new Map<string, VarInfo | null>();
  const globalOther = new Set<string>();
  for (const m of std) {
    for (const p of m.ast.procedures) {
      if (p.visibility !== 'public') continue;
      const k = lc(p.name);
      globalProcs.set(k, globalProcs.has(k) ? null : { proc: p, module: m });
    }
    for (const d of m.ast.variables) {
      if (d.scope !== 'public') continue;
      const k = lc(d.name);
      globalVars.set(k, globalVars.has(k) ? null : { type: resolveType(d.type, m), isArray: d.isArray });
    }
    for (const c of m.ast.consts) if (c.scope === 'public') globalOther.add(lc(c.name));
    for (const e of m.ast.enums) for (const x of e.members) globalOther.add(lc(x.name));
    globalOther.add(lc(m.name));
  }
  for (const m of modules) if (m.kind === 'form') globalOther.add(lc(m.name));
  const formNames = new Set(modules.filter(m => m.kind === 'form').map(m => lc(m.name)));
  const newable = new Set([...classes, ...formNames]);   // New Class1, New Form1 (another instance)

  for (const m of modules) {
    const moduleVars = new Map<string, VarInfo>(m.ast.variables.map(d => [lc(d.name), { type: resolveType(d.type, m), isArray: d.isArray }]));
    const moduleProcs = new Map(m.ast.procedures.map(p => [lc(p.name), p]));
    const moduleOther = new Set([...m.ast.consts.map(c => lc(c.name)), ...m.ast.enums.flatMap(e => e.members.map(x => lc(x.name)))]);
    const report = (line: number, message: string, hint = message) => out.push({ module: m.name, line, message, hint });
    const newDecl = (d: VarDecl) => {
      if (!d.isNew) return;
      const p = newProblem(resolveType(d.type, m), newable);
      if (p) report(d.line, p.message, p.hint);
    };
    const events = new Set((m.ast.events ?? []).map(e => lc(e.name)));
    const declOk = opts.onlyDecls ?? (() => !opts.only);
    for (const d of m.ast.variables) {
      if (!declOk(m, d)) continue;
      newDecl(d);
      if (d.withEvents && m.kind === 'module') report(d.line, 'Only valid in object module', 'Only valid in object module: WithEvents variables belong in a form or class module.');
    }
    for (const t of m.ast.types) for (const d of t.fields) if (declOk(m, d)) newDecl(d);

    for (const proc of m.ast.procedures) {
      if (opts.only && !opts.only(m, proc)) continue;
      const unknown = opts.unknownLocals?.(m, proc) ?? new Set<string>();
      // the event passes other arguments than the procedure takes: VB6 refuses to compile it (at run time it would be error 450)
      const eventParams = proc.kind === 'sub' && !proc.property ? m.eventParams?.get(lc(proc.name)) : undefined;
      const wrong = eventParams !== undefined ? signatureProblem(proc.name, proc.params, eventParams, false) : null;
      if (wrong) report(proc.line, `${EVENT_MISMATCH}: ${wrong}`, `${EVENT_MISMATCH}: ${wrong}`);
      // the procedure's own names: parameters, Dim / Static / ReDim anywhere in it, constants (VB6 scope is the procedure)
      const locals = new Map<string, VarInfo | null>();
      for (const p of proc.params) locals.set(lc(p.name), { type: resolveType(p.type, m), isArray: p.isArray || !!p.paramArray });
      if (proc.kind === 'function') locals.set(lc(proc.name), null);
      const declare = (body: Stmt[]): void => walkStmts(body, s => {
        if (s.kind === 'dim') for (const d of s.decls) locals.set(lc(d.name), { type: resolveType(d.type, m), isArray: d.isArray });
        else if (s.kind === 'const') for (const d of s.decls) locals.set(lc(d.name), null);
        else if (s.kind === 'redim') for (const d of s.decls) if (!locals.has(lc(d.name)) && !moduleVars.has(lc(d.name)) && !globalVars.has(lc(d.name))) locals.set(lc(d.name), { type: resolveType(d.type, m), isArray: true });
      }, () => {});
      declare(proc.body);

      const resolve = (name: string): Resolved => {
        const k = lc(name);
        if (unknown.has(k)) return null;
        if (locals.has(k)) { const v = locals.get(k); return v ? { var: v } : null; }
        const mv = moduleVars.get(k);
        if (mv) return { var: mv };
        const mp = moduleProcs.get(k);
        if (mp) return { proc: mp, module: m };
        if (moduleOther.has(k)) return null;
        const gp = globalProcs.get(k);
        if (gp !== undefined) return gp && !globalVars.has(k) && !globalOther.has(k) ? gp : null;
        const gv = globalVars.get(k);
        return gv && !globalOther.has(k) ? { var: gv } : null;
      };

      /** One argument for a parameter of a known procedure. */
      const arg = (callee: ProcDecl, calleeModule: CheckModule, p: Param, a: Expr | MissingArg, line: number) => {
        if (a.kind === 'missing' || p.paramArray) return;
        const paren = (a as { paren?: boolean }).paren === true;
        const ptype = resolveType(p.type, calleeModule);
        if (paren && (p.isArray || (typeof ptype === 'object' && 'userType' in ptype))) {
          const msg = 'Type mismatch: array or user-defined type expected';
          report(line, msg, `${msg}: ${callee.name}'s ${p.name} takes the ${p.isArray ? 'array' : 'record'} by reference; pass it without the parentheses.`);
          return;
        }
        if (paren || !p.byRef || p.isArray || ptype === 'Variant' || !comparable(ptype)) return;
        // a plain variable, or an element of an array variable
        let v: VarInfo | null = null, text = '', name = '';
        if (a.kind === 'name') {
          const r = resolve(a.name);
          if (r && 'var' in r && !r.var.isArray) { v = r.var; text = a.name; name = a.name; }
        } else if (a.kind === 'call' && a.target.kind === 'name' && a.args.length > 0) {
          const r = resolve(a.target.name);
          if (r && 'var' in r && r.var.isArray) { v = r.var; text = `${a.target.name}(...)`; name = `${a.target.name}()`; }
        }
        if (!v || !comparable(v.type) || sameType(v.type, ptype)) return;
        const msg = 'ByRef argument type mismatch';
        report(line, msg, `${msg}: ${callee.name}'s ${p.name} is ${typeText(ptype)}, ${text} is ${typeText(v.type)}; pass (${text}) or declare ${name} As ${typeText(ptype)}.`);
      };
      const call = (target: Expr, args: (Expr | MissingArg)[], line: number) => {
        if (target.kind !== 'name') return;
        const r = resolve(target.name);
        if (!r || !('proc' in r)) return;
        const names = argNames(args);
        let bound: (Expr | MissingArg | undefined)[] = args;
        if (names) {
          const params = r.proc.params.filter(p => !p.paramArray).map(p => p.name);
          const ordered: (Expr | MissingArg | undefined)[] = [];
          for (let i = 0; i < args.length; i++) {
            const index = argumentIndex(i, names[i], params);
            if (index < 0 || ordered[index] !== undefined) return; // runtime reports an invalid name or duplicate
            ordered[index] = args[i];
          }
          bound = ordered;
        }
        r.proc.params.forEach((p, i) => { const a = bound[i]; if (a) arg(r.proc, r.module, p, a, line); });
      };
      const expr = (e: Expr | MissingArg, line: number): void => {
        walkExpr(e, x => {
          if (x.kind === 'call') call(x.target, x.args, line);
          else if (x.kind === 'new') { const p = newProblem(resolveType({ objectType: x.typeName }, m), newable); if (p) report(line, p.message, p.hint); }
        });
      };
      walkStmts(proc.body, s => {
        if (s.kind === 'call') call(s.target, s.args, s.line);
        else if (s.kind === 'dim') for (const d of s.decls) newDecl(d);
        else if (s.kind === 'raiseEvent' && !events.has(lc(s.name))) report(s.line, 'Event not found', `Event not found: declare it first (Public Event ${s.name}(...)).`);
        else if ((s.kind === 'lset' || s.kind === 'rset') && s.target.kind === 'name') {
          const r = resolve(s.target.name);
          const t = r && 'var' in r && !r.var.isArray ? r.var.type : null;
          if (t && typeof t === 'object' && 'userType' in t) report(s.line, `Not supported in VibeBasic: ${s.kind === 'lset' ? 'LSet' : 'RSet'} of a user-defined type`);
        }
      }, expr);
    }
  }
  return out;
}

/** Every statement of `body`, nested ones included (`stmt`), and every expression a statement holds (`expr`, with its line). */
function walkStmts(body: Stmt[], stmt: (s: Stmt) => void, expr: (e: Expr | MissingArg, line: number) => void): void {
  const items = (list: PrintItem[], line: number) => { for (const it of list) { if (it.expr) expr(it.expr, line); if (it.fn?.arg) expr(it.fn.arg, line); } };
  for (const s of body) {
    stmt(s);
    const x = (e: Expr | MissingArg | undefined) => { if (e) expr(e, s.line); };
    switch (s.kind) {
      case 'dim': for (const d of s.decls) for (const b of d.bounds ?? []) { x(b.lower); x(b.upper); } break;
      case 'const': for (const d of s.decls) x(d.value); break;
      case 'redim': for (const d of s.decls) for (const b of d.bounds) { x(b.lower); x(b.upper); } break;
      case 'erase': break;
      case 'assign': x(s.target); x(s.value); break;
      // the call itself is the statement's (stmt); its arguments may hold calls too
      case 'call': if (s.target.kind !== 'name') x(s.target); s.args.forEach(x); break;
      case 'if': for (const b of s.branches) { x(b.cond); walkStmts(b.body, stmt, expr); } if (s.elseBody) walkStmts(s.elseBody, stmt, expr); break;
      case 'select':
        x(s.subject);
        for (const c of s.cases) {
          for (const t of c.tests) { if (t.kind === 'range') { x(t.from); x(t.to); } else x(t.value); }
          walkStmts(c.body, stmt, expr);
        }
        if (s.elseBody) walkStmts(s.elseBody, stmt, expr);
        break;
      case 'for': x(s.variable); x(s.from); x(s.to); x(s.step); walkStmts(s.body, stmt, expr); break;
      case 'forEach': x(s.variable); x(s.collection); walkStmts(s.body, stmt, expr); break;
      case 'do': x(s.test?.expr); walkStmts(s.body, stmt, expr); break;
      case 'while': x(s.cond); walkStmts(s.body, stmt, expr); break;
      case 'with': x(s.object); walkStmts(s.body, stmt, expr); break;
      case 'unload': case 'load': x(s.target); break;
      case 'debugPrint': items(s.items, s.line); break;
      case 'error': x(s.number); break;
      case 'mid': x(s.target); x(s.start); x(s.length); x(s.value); break;
      case 'lset': case 'rset': x(s.target); x(s.value); break;
      case 'open': x(s.path); x(s.file); x(s.recLen); break;
      case 'close': s.files.forEach(x); break;
      case 'printFile': case 'writeFile': x(s.file); items(s.items, s.line); break;
      case 'inputFile': case 'lineInput': x(s.file); s.targets.forEach(x); break;
      case 'getFile': case 'putFile': x(s.file); x(s.rec); x(s.target); break;
      case 'seekFile': x(s.file); x(s.pos); break;
      case 'name': x(s.from); x(s.to); break;
      case 'raiseEvent': s.args.forEach(x); break;
      case 'onGoto': x(s.index); break;
      case 'debugAssert': x(s.cond); break;
      case 'gfx': gfxExprs(s).forEach(x); break;
      case 'exit': case 'onError': case 'resume': case 'goto': case 'return': case 'label': case 'end': case 'stop': break;
      default: { const never: never = s; void never; }
    }
  }
}

/** `e` and every expression inside it. */
function walkExpr(e: Expr | MissingArg, visit: (e: Expr) => void): void {
  if (e.kind === 'missing') return;
  visit(e);
  switch (e.kind) {
    case 'member': walkExpr(e.object, visit); break;
    case 'call': walkExpr(e.target, visit); e.args.forEach(a => walkExpr(a, visit)); break;
    case 'unary': walkExpr(e.operand, visit); break;
    case 'binary': walkExpr(e.left, visit); walkExpr(e.right, visit); break;
    case 'typeOf': walkExpr(e.object, visit); break;
  }
}
