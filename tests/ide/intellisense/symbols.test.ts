import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { indexModule, ProjectIndex } from '../../../src/ide/intellisense/symbols';
import type { Project } from '../../../src/model/types';

const FORM = `Option Explicit
Private count As Integer
Public Const Max = 10
Private Type Pt
  X As Long
  Name As String
End Type
Public Enum Color
  Red = 1
  Blue
End Enum
Private Sub Go(ByVal n As Long, Optional s As String = "a")
  Dim count As String
  If n > 0 Then
    Dim inner As Double
  End If
End Sub
Public Function Twice(x As Integer) As Integer
  Twice = x * 2
End Function
`;

function project(formCode: string, modCode = '', extra: Partial<Project> = {}): Project {
  return {
    name: 'P', title: 'P', startupForm: 'Form1', assets: {}, iconAsset: null, components: [],
    forms: [{ id: 'f', name: 'Form1', props: {}, code: formCode, controls: [
      { id: 'c1', type: 'TextBox', name: 'Text1', index: null, parentId: null, props: {} },
      { id: 'c2', type: 'CommandButton', name: 'count', index: null, parentId: null, props: {} },
      { id: 'c3', type: 'Label', name: 'Lbl', index: 0, parentId: null, props: {} },
      { id: 'c4', type: 'Label', name: 'Lbl', index: 1, parentId: null, props: {} },
    ] }],
    modules: [{ id: 'm', name: 'Mod1', code: modCode }],
    ...extra,
  } as Project;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('symbol index', () => {
  test('locals, parameters, module variables, Types with fields, Enums and procedures with signatures are indexed', () => {
    const idx = indexModule('Form1', 'form', FORM)!;
    const by = (n: string) => idx.symbols.find(s => s.name === n)!;
    expect(by('count')).toMatchObject({ kind: 'variable', type: 'Integer', visibility: 'private', line: 2 });
    expect(by('Max')).toMatchObject({ kind: 'constant', value: '10', visibility: 'public' });
    expect(by('Pt').fields!.map(f => [f.name, f.type])).toEqual([['X', 'Long'], ['Name', 'String']]);
    expect(by('Color').members!.map(m => m.name)).toEqual(['Red', 'Blue']);
    expect(by('Blue')).toMatchObject({ kind: 'enumMember' });
    expect(by('Go')).toMatchObject({ kind: 'procedure', procKind: 'sub', visibility: 'private' });
    expect(by('Go').signature).toEqual([{ name: 'n', type: 'Long' }, { name: 's', type: 'String', optional: true, default: '"a"', byRef: true }]);
    expect(by('Twice')).toMatchObject({ procKind: 'function', returns: 'Integer' });
    const go = idx.procs.find(p => p.name === 'Go')!;
    expect(go.locals.map(l => [l.kind, l.name])).toEqual([['parameter', 'n'], ['parameter', 's'], ['variable', 'count'], ['variable', 'inner']]);
  });

  test('forms add their controls, a control array once with isArray', () => {
    const p = project(FORM);
    const ix = new ProjectIndex(() => p);
    const syms = ix.module('Form1')!.symbols.filter(s => s.kind === 'control');
    expect(syms.map(s => s.name)).toEqual(['Text1', 'count', 'Lbl']);
    expect(syms[2]).toMatchObject({ isArray: true, controlType: 'Label' });
  });

  test('scope: a local shadows a module variable and a control', () => {
    const p = project(FORM);
    const ix = new ProjectIndex(() => p);
    expect(ix.resolveName('Form1', 13, 'count')).toMatchObject({ kind: 'variable', type: 'String' });
    expect(ix.resolveName('Form1', 18, 'count')).toMatchObject({ kind: 'variable', type: 'Integer' });
    expect(ix.resolveName('Form1', 13, 'n')).toMatchObject({ kind: 'parameter' });
    expect(ix.resolveName('Form1', 18, 'n')).toBeUndefined();
    expect(ix.resolveName('Form1', 18, 'TEXT1')).toMatchObject({ kind: 'control' });
    expect(ix.resolveName('Form1', 18, 'Mod1')).toMatchObject({ kind: 'module' });
  });

  test('half-typed code keeps the last good index of the module', () => {
    const p = project(FORM);
    let parses = true;
    const ix = new ProjectIndex(() => p, undefined, (n, k, c) => (parses ? indexModule(n, k, c) : null));
    expect(ix.module('Form1')!.symbols.some(s => s.name === 'Go')).toBe(true);
    vi.advanceTimersByTime(400);
    parses = false;
    p.forms[0].code = 'Sub Half(';
    const stale = ix.module('Form1');
    expect(stale!.symbols.some(s => s.name === 'Go')).toBe(true);
  });

  test('Public names of a standard module are found from a form; Private ones are not', () => {
    const p = project(FORM, 'Public Shared As Long\nPrivate Hidden As Long\nPublic Sub Hello()\nEnd Sub\n');
    const ix = new ProjectIndex(() => p);
    expect(ix.resolveName('Form1', 18, 'Shared')).toMatchObject({ module: 'Mod1' });
    expect(ix.resolveName('Form1', 18, 'Hello')).toMatchObject({ kind: 'procedure' });
    expect(ix.resolveName('Form1', 18, 'Hidden')).toBeUndefined();
  });

  test('replacing the project indexes a same-name module with identical source as a class', () => {
    let p = project('', 'Public Shared As Long');
    const ix = new ProjectIndex(() => p);
    expect(ix.module('Mod1')?.kind).toBe('module');
    expect(ix.resolveName('Form1', 1, 'Shared')).toMatchObject({ module: 'Mod1' });

    p = project('', 'Public Shared As Long', { modules: [{ id: 'm', name: 'Mod1', kind: 'class', code: 'Public Shared As Long' }] });
    expect(ix.module('Mod1')?.kind).toBe('class');
    expect(ix.resolveName('Form1', 1, 'Shared')).toBeUndefined();
  });

  test('a replacement project has its own form symbols immediately, inside the throttle', () => {
    let p = project('Public OldName As Long');
    const ix = new ProjectIndex(() => p);
    expect(ix.resolveName('Form1', 1, 'OldName')).toMatchObject({ kind: 'variable' });
    p = project('Public NewName As Long');
    expect(ix.resolveName('Form1', 1, 'OldName')).toBeUndefined();
    expect(ix.resolveName('Form1', 1, 'NewName')).toMatchObject({ kind: 'variable' });
  });

  test('an unparseable form in a replacement project cannot use the old project’s symbols', () => {
    let p = project('Public OldName As Long');
    const ix = new ProjectIndex(() => p, undefined, (n, k, c) => c === 'Sub Half(' ? null : indexModule(n, k, c));
    expect(ix.resolveName('Form1', 1, 'OldName')).toMatchObject({ kind: 'variable' });
    vi.advanceTimersByTime(400);
    p = project('Sub Half(');
    expect(ix.resolveName('Form1', 1, 'OldName')).toBeUndefined();
  });

  test('the index is not rebuilt when the code is unchanged, and a change is re-indexed at most every 300 ms', () => {
    const spy = vi.fn(indexModule);
    const p = project(FORM);
    const ix = new ProjectIndex(() => p, undefined, spy);
    ix.module('Form1'); ix.module('Form1');
    expect(spy.mock.calls.filter(c => c[0] === 'Form1')).toHaveLength(1);
    p.forms[0].code += 'Public Sub Added()\nEnd Sub\n';
    vi.advanceTimersByTime(100);
    expect(ix.module('Form1')!.symbols.some(s => s.name === 'Added')).toBe(false);
    vi.advanceTimersByTime(250);
    expect(ix.module('Form1')!.symbols.some(s => s.name === 'Added')).toBe(true);
  });

  test('an unclosed last Sub still has its parameter and locals from the lines inside it', () => {
    const code = 'Private Sub Typing(ByVal n As Long)\n  Dim total As Long\n  total = n\n  ';
    const p = project(code);
    const ix = new ProjectIndex(() => p);
    expect(ix.module('Form1')!.procs[0]).toMatchObject({ name: 'Typing', line: 1, endLine: 4 });
    expect(ix.resolveName('Form1', 3, 'total')).toMatchObject({ kind: 'variable', type: 'Long' });
    expect(ix.resolveName('Form1', 3, 'n')).toMatchObject({ kind: 'parameter' });
  });

  test('an unclosed Sub followed by a closed Sub: both are indexed, each with its own range and locals', () => {
    const code = 'Sub A(x As Long)\n  Dim a1 As Long\n\nSub B(y As Long)\n  Dim b1 As Long\nEnd Sub\n';
    const idx = indexModule('Form1', 'form', code)!;
    expect(idx.procs.map(p => [p.name, p.line, p.endLine])).toEqual([['A', 1, 3], ['B', 4, 6]]);
    expect(idx.procs[0].locals.map(l => l.name)).toEqual(['x', 'a1']);
    expect(idx.procs[1].locals.map(l => l.name)).toEqual(['y', 'b1']);
    expect(idx.symbols.filter(s => s.kind === 'procedure').map(s => s.name)).toEqual(['A', 'B']);
    const p = project(code);
    const ix = new ProjectIndex(() => p);
    expect(ix.resolveName('Form1', 5, 'b1')).toBeDefined();
    expect(ix.resolveName('Form1', 5, 'a1')).toBeUndefined();
    expect(ix.resolveName('Form1', 2, 'a1')).toBeDefined();
  });

  test('named() is inScope() filtered by name, through maps that are remade only when a module is re-indexed', () => {
    const mod = 'Public Shared As Long\nPrivate Hidden As Long\nPublic count As Long\nPublic Sub Go()\nEnd Sub\n';
    const other = { id: 'm2', name: 'Mod2', code: 'Public Shared As String\nPublic Sub Mod1()\nEnd Sub\n' };
    const p = project(FORM, mod, {});
    p.modules.push(other, { id: 'k', name: 'Class1', code: 'Public Shared As Long', kind: 'class' });
    const spy = vi.fn(indexModule);
    const ix = new ProjectIndex(() => p, undefined, spy);
    for (const [m, line] of [['Form1', 16], ['Form1', 1], ['Mod1', 1], ['Mod2', 1], ['Class1', 1]] as const) {
      for (const n of ['count', 'Shared', 'Hidden', 'Go', 'mod1', 'Form1', 'Class1', 'Text1', 'Blue', 'nothing']) {
        expect(ix.named(m, line, n), `${m}:${line} ${n}`).toEqual(ix.inScope(m, line).filter(s => s.name.toLowerCase() === n.toLowerCase()));
        expect(ix.resolveName(m, line, n)).toEqual(ix.inScope(m, line).find(s => s.name.toLowerCase() === n.toLowerCase()));
      }
    }
    const calls = spy.mock.calls.length;
    ix.resolveName('Form1', 1, 'Shared');
    expect(spy.mock.calls.length).toBe(calls);                       // nothing re-indexed between lookups
    // a module's change reaches the Public names
    p.modules[0].code = 'Public Fresh As Long\n';
    vi.advanceTimersByTime(400);
    expect(ix.resolveName('Form1', 1, 'Fresh')).toMatchObject({ module: 'Mod1' });
    expect(ix.resolveName('Form1', 1, 'Shared')).toMatchObject({ module: 'Mod2' });
  });
});

describe('controls changes', () => {
  const ctl = (name: string, type = 'TextBox', index: number | null = null) => ({ id: name + index, type, name, index, parentId: null, props: {} });
  const second = (controls: ReturnType<typeof ctl>[], code = '') => ({ id: 'f2', name: 'Form2', props: {}, code, controls });
  const names = (ix: ProjectIndex, m: string) => ix.module(m)!.symbols.filter(s => s.kind === 'control').map(s => s.name);

  test('adding, deleting and renaming a control show at once with the code unchanged, even inside the throttle', () => {
    const p = project(FORM);
    p.forms.push(second([ctl('Command1', 'CommandButton')]) as never);
    const ix = new ProjectIndex(() => p);
    expect(names(ix, 'Form2')).toEqual(['Command1']);
    p.forms[1].controls = [ctl('txtName')] as never;
    expect(names(ix, 'Form2')).toEqual(['txtName']);
    p.forms[1].controls = [ctl('txtName2')] as never;
    expect(names(ix, 'Form2')).toEqual(['txtName2']);
    p.forms[1].controls = [ctl('txtName2', 'TextBox', 0)] as never;
    expect(ix.module('Form2')!.symbols.find(s => s.name === 'txtName2')!.isArray).toBe(true);
    // a code change inside the throttle keeps the old code index, with the new controls
    p.forms[1].code = 'Public Sub Added()\nEnd Sub\n';
    p.forms[1].controls = [ctl('other')] as never;
    expect(names(ix, 'Form2')).toEqual(['other']);
  });

  test('a new project with an identical empty form has its own controls only', () => {
    let p = project('');
    const ix = new ProjectIndex(() => p);
    expect(names(ix, 'Form1')).toEqual(['Text1', 'count', 'Lbl']);
    p = project('');
    p.forms[0].controls = [ctl('Only')] as never;
    expect(names(ix, 'Form1')).toEqual(['Only']);
  });

  test('the code is not re-indexed when only the controls change', () => {
    const spy = vi.fn(indexModule);
    const p = project(FORM);
    const ix = new ProjectIndex(() => p, undefined, spy);
    ix.module('Form1');
    p.forms[0].controls = [ctl('Zed')] as never;
    ix.module('Form1');
    expect(spy.mock.calls.filter(c => c[0] === 'Form1')).toHaveLength(1);
  });
});
