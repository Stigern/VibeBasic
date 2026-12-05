// The symbol index of the user's project: variables, constants, parameters, procedures, Types, Enums, controls, forms,
// modules and classes, built from the lenient parser, with scope lookup. Every list and tip asks it, so it is cheap:
// one index per module, cached by the module's code text, rebuilt at most once per 300 ms, and the last good index
// is kept while the user types code that does not parse.

import { exprToString, type Param as AstParam, type ProcDecl, type Stmt, type VBTypeName, type VarDecl } from '../../lang/ast';
import { parseModuleLenient } from '../../lang/parseStatements';
import type { ControlType, Project } from '../../model/types';
import type { Param } from './catalog/types';

export interface Sym {
  name: string;
  kind: 'variable' | 'constant' | 'parameter' | 'procedure' | 'type' | 'enum' | 'enumMember' | 'control' | 'form' | 'module' | 'class';
  type?: string;
  isArray?: boolean;
  module: string;
  /** 1-based line of the module's code text. */
  line: number;
  visibility?: 'public' | 'private';
  signature?: Param[];
  returns?: string;
  procKind?: 'sub' | 'function' | 'get' | 'let' | 'set';
  fields?: Sym[];
  members?: Sym[];
  controlType?: ControlType;
  value?: string;
}

export interface ModuleIndex {
  name: string;
  kind: 'form' | 'module' | 'class';
  symbols: Sym[];
  procs: { name: string; line: number; endLine: number; locals: Sym[] }[];
}

/** Re-index a module whose text changed at most this often. */
const REINDEX_MS = 300;

const lc = (s: string) => s.toLowerCase();

function typeText(t: VBTypeName | undefined): string | undefined {
  if (!t) return undefined;
  if (typeof t === 'string') return t;
  return 'userType' in t ? t.userType : t.objectType;
}

function varSym(v: VarDecl, module: string, visibility?: 'public' | 'private'): Sym {
  const s: Sym = { name: v.name, kind: 'variable', module, line: v.line };
  const type = typeText(v.type);
  if (type) s.type = type;
  if (v.isArray) s.isArray = true;
  if (visibility) s.visibility = visibility;
  return s;
}

function paramOf(p: AstParam): Param {
  const out: Param = { name: p.name };
  const type = typeText(p.type);
  if (type) out.type = type;
  if (p.optional) out.optional = true;
  if (p.defaultValue) out.default = exprToString(p.defaultValue);
  if (p.byRef) out.byRef = true;
  if (p.paramArray) out.paramArray = true;
  return out;
}

/** Collects the Dim, Static and Const declarations of a procedure body, however deeply nested in blocks. */
function collectLocals(stmts: Stmt[] | undefined, module: string, out: Sym[]): void {
  for (const s of stmts ?? []) {
    if (s.kind === 'dim') {
      for (const d of s.decls) out.push(varSym(d, module));
    } else if (s.kind === 'const') {
      for (const d of s.decls) {
        const c: Sym = { name: d.name, kind: 'constant', module, line: d.line, value: exprToString(d.value) };
        const type = typeText(d.type);
        if (type) c.type = type;
        out.push(c);
      }
    }
    const b = s as unknown as { body?: Stmt[]; elseBody?: Stmt[]; branches?: { body: Stmt[] }[]; cases?: { body: Stmt[] }[] };
    collectLocals(b.body, module, out);
    collectLocals(b.elseBody, module, out);
    for (const x of b.branches ?? []) collectLocals(x.body, module, out);
    for (const x of b.cases ?? []) collectLocals(x.body, module, out);
  }
}

function procSym(p: ProcDecl, module: string): Sym {
  const s: Sym = {
    name: p.name, kind: 'procedure', module, line: p.line, visibility: p.visibility,
    procKind: p.property ?? p.kind, signature: p.params.map(paramOf),
  };
  if (p.kind === 'function') {
    const r = typeText(p.returnType);
    if (r) s.returns = r;
  }
  return s;
}

const HEADER = /^\s*(?:(?:public|private|friend)\s+)?(?:static\s+)?(sub|function|property\s+(?:get|let|set))\b/i;
const CLOSER = /^\s*end\s+(sub|function|property)\b/i;

/**
 * Closes the procedures that have no `End Sub` (code being typed) without adding or moving a line: the closer is put in
 * front of the next procedure's header on its own line, or after the last line. `ends` gives the real last line of each
 * repaired procedure (by header line), since the parser would report the repaired line.
 */
function closeOpenProcedures(code: string): { code: string; ends: Map<number, number> } {
  const lines = code.split('\n');
  const ends = new Map<number, number>();
  let open: { line: number; word: string } | null = null;
  const closeBefore = (i: number) => {
    if (!open) return;
    ends.set(open.line, i);
    open = null;
  };
  for (let i = 0; i < lines.length; i++) {
    if (open && CLOSER.test(lines[i])) { open = null; continue; }
    const h = HEADER.exec(lines[i]);
    if (!h) continue;
    if (open) {
      lines[i] = `End ${open.word}: ${lines[i]}`;
      closeBefore(i);
    }
    open = { line: i + 1, word: h[1].split(/\s+/)[0].replace(/^./, c => c.toUpperCase()) };
  }
  if (open) {
    const last = open as { line: number; word: string };
    ends.set(last.line, lines.length);
    lines.push(`End ${last.word}`);
  }
  return { code: lines.join('\n'), ends };
}

/** Indexes one module's code; null when the lenient parse gives no AST. */
export function indexModule(name: string, kind: ModuleIndex['kind'], code: string): ModuleIndex | null {
  const repaired = closeOpenProcedures(code);
  const { ast } = parseModuleLenient(repaired.code, name);
  if (!ast) return null;
  for (const p of ast.procedures) {
    const end = repaired.ends.get(p.line);
    if (end !== undefined) p.endLine = end;
  }
  const symbols: Sym[] = [];
  for (const v of ast.variables) symbols.push(varSym(v, name, v.scope === 'public' ? 'public' : 'private'));
  for (const c of ast.consts) {
    const s: Sym = { name: c.name, kind: 'constant', module: name, line: c.line, visibility: c.scope, value: exprToString(c.value) };
    const type = typeText(c.type);
    if (type) s.type = type;
    symbols.push(s);
  }
  for (const t of ast.types) {
    symbols.push({ name: t.name, kind: 'type', module: name, line: t.line, visibility: t.visibility,
      fields: t.fields.map(f => varSym(f, name)) });
  }
  for (const e of ast.enums) {
    const members: Sym[] = e.members.map(m => ({ name: m.name, kind: 'enumMember', module: name, line: e.line,
      visibility: e.visibility, type: e.name, value: String(m.value) }));
    symbols.push({ name: e.name, kind: 'enum', module: name, line: e.line, visibility: e.visibility, members });
    symbols.push(...members);
  }
  const procs: ModuleIndex['procs'] = [];
  for (const p of ast.procedures) {
    symbols.push(procSym(p, name));
    const locals: Sym[] = p.params.map(a => {
      const s: Sym = { name: a.name, kind: 'parameter', module: name, line: p.line };
      const type = typeText(a.type);
      if (type) s.type = type;
      if (a.isArray) s.isArray = true;
      return s;
    });
    collectLocals(p.body, name, locals);
    procs.push({ name: p.name, line: p.line, endLine: p.endLine, locals });
  }
  return { name, kind, symbols, procs };
}

interface Entry {
  code: string;
  /** The controls (name, type, index) the index was made with. */
  sig: string;
  /** The index from the code alone; `index` is this plus the controls. */
  base: ModuleIndex | null;
  index: ModuleIndex | null;
  /** When the code text last changed from what was indexed. */
  builtAt: number;
}

export class ProjectIndex {
  private indexedProject?: Project;
  private cache = new Map<string, Entry>();
  /** Each module index's symbols by lower-case name, in their order (made once per index). */
  private byName = new WeakMap<ModuleIndex, Map<string, Sym[]>>();
  /** The Public symbols of the standard modules by lower-case name, in module order; remade when one of those indexes is rebuilt. */
  private publics: { from: (ModuleIndex | null)[]; map: Map<string, Sym[]> } | null = null;

  /** `now` and `build` are injectable so the 300 ms throttle and the caching can be tested without waiting. */
  constructor(private getProject: () => Project, private now: () => number = () => Date.now(),
    private build: typeof indexModule = indexModule) {}

  private find(p: Project, name: string): { kind: ModuleIndex['kind']; code: string; controls?: Project['forms'][number]['controls']; name: string } | undefined {
    const key = lc(name);
    const f = p.forms.find(x => lc(x.name) === key);
    if (f) return { kind: 'form', code: f.code, controls: f.controls, name: f.name };
    const m = p.modules.find(x => lc(x.name) === key);
    if (m) return { kind: m.kind === 'class' ? 'class' : 'module', code: m.code, name: m.name };
    return undefined;
  }

  /** The index of a form, module or class; stale by up to 300 ms (so its line ranges may be those of older text), and the last good one when the text does not parse. */
  module(name: string): ModuleIndex | null {
    const project = this.getProject();
    // Commands edit a live project in place. A replacement starts with fresh indexes.
    if (this.indexedProject !== project) {
      this.indexedProject = project;
      this.cache.clear();
      this.publics = null;
    }
    const src = this.find(project, name);
    if (!src) return null;
    const key = lc(src.name);
    const hit = this.cache.get(key);
    const sig = controlsSignature(src.controls);
    if (hit && hit.code === src.code && hit.sig === sig) return hit.index;
    const t = this.now();
    // the code is unchanged, or changed within the throttle; controls are cheap, so they never wait
    if (hit && (hit.code === src.code || (hit.index && t - hit.builtAt < REINDEX_MS))) {
      if (hit.sig !== sig) {
        hit.index = withControls(hit.base, src.controls);
        hit.sig = sig;
      }
      return hit.index;
    }
    const base = this.build(src.name, src.kind, src.code) ?? hit?.base ?? null;
    this.cache.set(key, { code: src.code, sig, base, index: withControls(base, src.controls), builtAt: t });
    return this.cache.get(key)!.index;
  }

  /** Forms, classes and standard modules as project-level names. */
  private projectNames(): Sym[] {
    const p = this.getProject();
    return [
      ...p.forms.map((f): Sym => ({ name: f.name, kind: 'form', module: f.name, line: 1 })),
      ...p.modules.map((m): Sym => ({ name: m.name, kind: m.kind === 'class' ? 'class' : 'module', module: m.name, line: 1 })),
    ];
  }

  /** The names visible at a line of a module, nearest first: locals, the module, Public names of standard modules, project names. */
  inScope(moduleName: string, line: number): Sym[] {
    const idx = this.module(moduleName);
    if (!idx) return this.projectNames();
    const out: Sym[] = [];
    const proc = idx.procs.find(p => line >= p.line && line <= p.endLine);
    if (proc) out.push(...proc.locals);
    out.push(...idx.symbols);
    for (const m of this.getProject().modules) {
      if (m.kind === 'class' || lc(m.name) === lc(idx.name)) continue;
      const other = this.module(m.name);
      if (other) for (const s of other.symbols) if (s.visibility === 'public') out.push(s);
    }
    out.push(...this.projectNames());
    return out;
  }

  private names(idx: ModuleIndex): Map<string, Sym[]> {
    let map = this.byName.get(idx);
    if (!map) {
      map = new Map();
      for (const s of idx.symbols) push(map, s);
      this.byName.set(idx, map);
    }
    return map;
  }

  private publicNames(): Map<string, Sym[]> {
    const from = this.getProject().modules.filter(m => m.kind !== 'class').map(m => this.module(m.name));
    const kept = this.publics;
    if (kept && kept.from.length === from.length && kept.from.every((x, i) => x === from[i])) return kept.map;
    const map = new Map<string, Sym[]>();
    for (const idx of from) for (const s of idx?.symbols ?? []) if (s.visibility === 'public') push(map, s);
    this.publics = { from, map };
    return map;
  }

  /** The names in scope at a line that are spelled `name` (any case), nearest first: `inScope` filtered by name, through maps. */
  named(moduleName: string, line: number, name: string): Sym[] {
    const key = lc(name);
    const p = this.getProject();
    const project: Sym[] = [];
    for (const f of p.forms) if (lc(f.name) === key) project.push({ name: f.name, kind: 'form', module: f.name, line: 1 });
    for (const m of p.modules) if (lc(m.name) === key) project.push({ name: m.name, kind: m.kind === 'class' ? 'class' : 'module', module: m.name, line: 1 });
    const idx = this.module(moduleName);
    if (!idx) return project;
    const out: Sym[] = [];
    const proc = idx.procs.find(x => line >= x.line && line <= x.endLine);
    if (proc) for (const s of proc.locals) if (lc(s.name) === key) out.push(s);
    out.push(...this.names(idx).get(key) ?? []);
    // the module's own names came above; the other standard modules' Public ones follow
    for (const s of this.publicNames().get(key) ?? []) if (lc(s.module) !== lc(idx.name)) out.push(s);
    out.push(...project);
    return out;
  }

  /** A type or an enum declared anywhere in the project, by name; undefined when there is none. */
  findDeclared(name: string, kind: 'type' | 'enum'): Sym | undefined {
    const key = lc(name);
    const p = this.getProject();
    for (const m of [...p.forms, ...p.modules]) {
      const idx = this.module(m.name);
      const hit = idx && this.names(idx).get(key)?.find(s => s.kind === kind);
      if (hit) return hit;
    }
    return undefined;
  }

  resolveName(moduleName: string, line: number, name: string): Sym | undefined {
    return this.named(moduleName, line, name)[0];
  }
}

function push(map: Map<string, Sym[]>, s: Sym): void {
  const k = lc(s.name);
  const list = map.get(k);
  if (list) list.push(s); else map.set(k, [s]);
}

/** Adds a form's controls to its index; a control array is one symbol with `isArray`. */
function addControls(idx: ModuleIndex, controls: Project['forms'][number]['controls']): void {
  const seen = new Set<string>();
  for (const c of controls) {
    const key = lc(c.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const s: Sym = { name: c.name, kind: 'control', module: idx.name, line: 1, controlType: c.type, type: c.type };
    if (c.index !== null) s.isArray = true;
    idx.symbols.push(s);
  }
}

type Controls = Project['forms'][number]['controls'];

function controlsSignature(controls: Controls | undefined): string {
  return controls ? controls.map(c => `${c.name}\u0001${c.type}\u0001${c.index}`).join('\u0002') : '';
}

/** A copy of the code-only index with the form's controls added (a new object, so caches keyed on the index renew). */
function withControls(base: ModuleIndex | null, controls: Controls | undefined): ModuleIndex | null {
  if (!base || !controls) return base;
  const idx: ModuleIndex = { ...base, symbols: [...base.symbols] };
  addControls(idx, controls);
  return idx;
}
