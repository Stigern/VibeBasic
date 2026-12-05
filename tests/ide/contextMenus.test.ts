// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { EditorView } from '@codemirror/view';
import { attachContextMenus, type ContextMenuEnv } from '../../src/ide/contextMenus';
import { openCodeWindow, registerCodeActions } from '../../src/ide/codeWindow';
import { openDesigner, registerDesignerActions } from '../../src/ide/designer';
import { IdeState } from '../../src/ide/ideState';
import { buildLayout, type IdeLayout } from '../../src/ide/layout';
import { buildMenus, type IdeActions } from '../../src/ide/menus';
import { createProjectExplorer, registerProjectActions } from '../../src/ide/projectExplorer';
import { createToolbox } from '../../src/ide/toolbox';
import { addControlsCmd } from '../../src/model/commands';
import { newControl } from '../../src/model/controls';
import { platform, setPlatform, winPaths } from '../../src/platform';

// jsdom has no layout; CodeMirror measures through Range rects
const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} };
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => rect as DOMRect;

let ide: IdeState, layout: IdeLayout, actions: IdeActions, env: ContextMenuEnv, detach: () => void;
let docked = true;
const hidePane = vi.fn();

beforeEach(() => {
  document.body.innerHTML = '';
  ide = new IdeState();
  layout = buildLayout(document.body.appendChild(document.createElement('div')));
  actions = {};
  registerDesignerActions(ide, actions);
  registerCodeActions(ide, actions, { mdiHost: layout.mdiHost, actions });
  registerProjectActions(ide, actions, { mdiHost: layout.mdiHost, actions });
  actions.components = vi.fn();
  docked = true;
  hidePane.mockReset();
  env = {
    menus: buildMenus(actions, ide), state: ide, actions, hidePane,
    toolbox: { isDocked: () => docked, setDocked: d => { docked = d; } },
  };
  detach = attachContextMenus(document, env);
});
afterEach(() => detach());

const rightClick = (el: Element, init: MouseEventInit = {}) => {
  const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...init });
  el.dispatchEvent(e);
  return e;
};
const menuEl = () => document.querySelector<HTMLElement>('.popup98-menu');
const entries = (menu: Element | null = menuEl()) => [...(menu?.children ?? [])].map(i => {
  if (i.classList.contains('sep')) return '-';
  const label = i.querySelector('.menu98-label')!.textContent!;
  const marks = `${i.classList.contains('disabled') ? ' (off)' : ''}${i.classList.contains('checked') ? ' (on)' : ''}`;
  return label + marks;
});
const entry = (label: string, menu: Element | null = menuEl()) =>
  [...(menu?.querySelectorAll<HTMLElement>(':scope > .menu98-item') ?? [])].find(i => i.querySelector('.menu98-label')?.textContent === label)!;

test('the Toolbox, also its empty part below the tools, has a VB6 menu; Components... opens Project > Components', () => {
  createToolbox(layout.toolboxHost, ide);
  const e = rightClick(layout.toolboxHost);   // the pane body, not a tool button
  expect(e.defaultPrevented).toBe(true);      // no WebView menu
  expect(entries()).toEqual(['Components...', '-', 'Add Tab... (off)', '-', 'Dockable (on)', 'Hide']);
  expect(entry('Components...').querySelector('.menu98-shortcut')!.textContent).toBe('Ctrl+T');
  entry('Components...').click();
  expect(actions.components).toHaveBeenCalledTimes(1);
  expect(menuEl()).toBeNull();
  // on a tool button and on the title bar as well
  rightClick(layout.toolboxHost.querySelector('.tbx98-btn')!);
  expect(entries()[0]).toBe('Components...');
  rightClick(layout.panes.toolbox.el.querySelector('.title-bar')!);
  expect(entries()[0]).toBe('Components...');
});

test('Toolbox menu: Add Tab... does nothing, Dockable floats and docks, Hide hides; Components... is greyed out while running', () => {
  createToolbox(layout.toolboxHost, ide);
  rightClick(layout.toolboxHost);
  entry('Add Tab...').click();
  expect(menuEl()).not.toBeNull();            // a disabled entry keeps the menu open
  entry('Dockable').click();
  expect(docked).toBe(false);
  rightClick(layout.toolboxHost);
  expect(entries()).toContain('Dockable');    // not checked while floating
  entry('Dockable').click();
  expect(docked).toBe(true);
  rightClick(layout.toolboxHost);
  entry('Hide').click();
  expect(hidePane).toHaveBeenCalledWith('toolbox');
  ide.setMode('run');
  rightClick(layout.toolboxHost);
  expect(entries()[0]).toBe('Components... (off)');
});

test('the WebView menu is suppressed elsewhere but kept in text fields and where a window handles it itself', () => {
  const plain = layout.statusHost;
  expect(rightClick(plain).defaultPrevented).toBe(true);
  expect(menuEl()).toBeNull();
  const input = layout.propertiesHost.appendChild(document.createElement('input'));
  const area = layout.propertiesHost.appendChild(document.createElement('textarea'));
  const check = layout.propertiesHost.appendChild(Object.assign(document.createElement('input'), { type: 'checkbox' }));
  expect(rightClick(input).defaultPrevented).toBe(false);
  expect(rightClick(area).defaultPrevented).toBe(false);
  expect(rightClick(check).defaultPrevented).toBe(true);
  // a widget with its own menu (Locals / Watches) wins: no second menu
  const own = layout.localsHost.appendChild(document.createElement('div'));
  own.addEventListener('contextmenu', ev => ev.preventDefault());
  rightClick(own);
  expect(menuEl()).toBeNull();
  // a development build keeps the WebView's menu on Shift+right-click (Inspect)
  expect(rightClick(plain, { shiftKey: true }).defaultPrevented).toBe(!import.meta.env.DEV);
});

test('a second right-click replaces the open menu; Escape and a click outside close it', () => {
  createToolbox(layout.toolboxHost, ide);
  rightClick(layout.toolboxHost);
  rightClick(layout.toolboxHost);
  expect(document.querySelectorAll('.popup98-menu')).toHaveLength(1);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  expect(menuEl()).toBeNull();
  rightClick(layout.toolboxHost);
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  expect(menuEl()).toBeNull();
});

test('keyboard: arrows skip greyed-out entries and Enter chooses', () => {
  createToolbox(layout.toolboxHost, ide);
  rightClick(layout.toolboxHost);
  const key = (k: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  key('ArrowDown'); key('ArrowDown');         // Components..., then Dockable (Add Tab... is greyed out)
  expect(menuEl()!.querySelector('.hot .menu98-label')!.textContent).toBe('Dockable');
  key('Enter');
  expect(docked).toBe(false);
  expect(menuEl()).toBeNull();
});

test('Project Explorer: an item, the project and the Add submenu', () => {
  createProjectExplorer(layout.projectHost, ide);
  const formRow = layout.projectHost.querySelector<HTMLElement>('.pe98-form[data-id]')!;
  formRow.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  rightClick(formRow);
  expect(entries()).toEqual(['View Code', 'View Object', 'Properties (off)', '-', 'Add', '-', 'Remove Form1', '-', 'Hide']);
  entry('View Object').click();
  expect(ide.activeView).toEqual({ kind: 'designer', formId: ide.project.forms[0].id });
  // the project row: project commands and Add ▶ Module
  rightClick(layout.projectHost.querySelector('.pe98-project')!);
  expect(entries()).toEqual(['Project1 Properties... (off)', '-', 'Add', '-', 'Save Project (off)', 'Save Project As... (off)', '-', 'Hide']);
  const add = entry('Add');
  add.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  const sub = add.querySelector('.menu98.sub')!;
  expect(entries(sub)).toEqual(['Form', 'MDI Form', 'Module', 'Class Module', '-', 'File... (off)']);
  entry('Module', sub).click();
  expect(ide.project.modules.map(m => m.name)).toEqual(['Module1']);
  expect(menuEl()).toBeNull();
  // a module: View Object is greyed out
  rightClick(layout.projectHost.querySelector('.pe98-module[data-id]')!);
  expect(entries()[1]).toBe('View Object (off)');
  expect(entries()).toContain('Remove Module1');
});

test('designer: a right-click selects the control under the pointer and shows the control menu; on the form, the form menu', () => {
  const form = ide.project.forms[0];
  const btn = newControl(form, 'CommandButton', { left: 300, top: 300 }, null);
  ide.stack.execute(addControlsCmd(form.id, [btn]));
  openDesigner(ide, form.id, { mdiHost: layout.mdiHost, actions });
  const client = layout.mdiHost.querySelector('.vb-form-client') as HTMLElement;
  const OX = 100, OY = 50;
  client.getBoundingClientRect = () => ({ left: OX, top: OY, right: OX + 400, bottom: OY + 300, width: 400, height: 300, x: OX, y: OY, toJSON() {} });
  const at = (tw: number) => ({ clientX: OX + tw / 15 + 5, clientY: OY + tw / 15 + 5 });
  const right = (tw: number) => {
    client.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 2, ...at(tw) }));
    rightClick(client, at(tw));
  };
  right(300);
  expect(ide.selection).toEqual({ formId: form.id, ids: [btn.id] });
  expect(entries()).toEqual(['Cut', 'Copy', 'Paste (off)', 'Delete', '-', 'Bring to Front', 'Send to Back', '-', 'View Code', '-', 'Properties (off)']);
  entry('Delete').click();
  expect(form.controls).toHaveLength(0);
  right(1500);
  expect(ide.selection).toEqual({ formId: form.id, ids: [] });
  expect(entries()).toEqual(['View Code', 'Menu Editor... (off)', 'Lock Controls', '-', 'Paste (off)', '-', 'Properties (off)']);
  entry('Lock Controls').click();
  expect(ide.controlsLocked).toBe(true);
  right(1500);
  expect(entries()[2]).toBe('Lock Controls (on)');
  entry('View Code').click();
  expect(ide.activeView).toEqual({ kind: 'code', itemId: form.id });
});

test('the breakpoint margin only toggles on primary press or the clicked line’s menu command', () => {
  const form = ide.project.forms[0];
  form.code = 'Sub Main()\n  x = 1\n  x = 2\nEnd Sub';
  const cw = openCodeWindow(ide, form.id, { mdiHost: layout.mdiHost, actions });
  const view = (cw as unknown as { view: EditorView }).view;
  cw.gotoLine(3);
  const margin = view.dom.querySelector('.cm-vb-margin')!;
  // jsdom has no geometry. Place the margin click on line 2, outside the code text.
  vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(view.lineBlockAt(view.state.doc.line(2).from));
  vi.spyOn(view, 'posAtCoords').mockReturnValue(null);
  const press = (button: number) => margin.dispatchEvent(new MouseEvent('mousedown', { button, bubbles: true, cancelable: true }));
  const openMenu = () => { press(2); rightClick(margin, { button: 2 }); };

  openMenu();
  expect(cw.breakpointLines()).toEqual([]);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(cw.breakpointLines()).toEqual([]);
  press(1);
  expect(cw.breakpointLines()).toEqual([]);

  press(0);
  expect(cw.breakpointLines()).toEqual([2]);
  openMenu();
  expect(cw.breakpointLines()).toEqual([2]);
  entry('Toggle Breakpoint').click();
  expect(cw.breakpointLines()).toEqual([]);
});

test('macOS Control-click opens the gutter menu without setting a breakpoint', () => {
  const current = platform(), nativePaths = winPaths();
  setPlatform('mac');
  try {
    const form = ide.project.forms[0];
    form.code = 'Sub Main()\n  x = 1\nEnd Sub';
    const cw = openCodeWindow(ide, form.id, { mdiHost: layout.mdiHost, actions });
    const view = (cw as unknown as { view: EditorView }).view;
    const margin = view.dom.querySelector('.cm-vb-margin')!;
    vi.spyOn(view, 'lineBlockAtHeight').mockReturnValue(view.lineBlockAt(view.state.doc.line(2).from));

    margin.dispatchEvent(new MouseEvent('mousedown', { ctrlKey: true, button: 0, bubbles: true, cancelable: true }));
    rightClick(margin, { ctrlKey: true, button: 0 });
    expect(menuEl()).not.toBeNull();
    expect(cw.breakpointLines()).toEqual([]);
  } finally {
    setPlatform(current, nativePaths);
  }
});

test('the breakpoint menu targets the clicked line within a preserved multiline selection', () => {
  const form = ide.project.forms[0];
  form.code = 'Sub Main()\n  x = 1\n  x = 2\nEnd Sub';
  const cw = openCodeWindow(ide, form.id, { mdiHost: layout.mdiHost, actions });
  const view = (cw as unknown as { view: EditorView }).view;
  const from = view.state.doc.line(2).from, to = view.state.doc.line(3).to;
  view.dispatch({ selection: { anchor: from, head: to } });
  vi.spyOn(view, 'posAtCoords').mockReturnValue(from + 2);
  rightClick(view.contentDOM, { button: 2 });
  expect(view.state.selection.main.from).toBe(from);
  expect(view.state.selection.main.to).toBe(to);
  entry('Toggle Breakpoint').click();
  expect(cw.breakpointLines()).toEqual([2]);
});

test('code window: Edit, IntelliSense, breakpoint and watch commands; Select All and Cut act on the editor', async () => {
  const cw = openCodeWindow(ide, ide.project.forms[0].id, { mdiHost: layout.mdiHost, actions });
  const view = (cw as unknown as { view: EditorView }).view;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: 'abc' } });
  rightClick(view.contentDOM);
  expect(entries()).toEqual(['Cut (off)', 'Copy (off)', 'Paste', 'Select All', '-',
    'List Members', 'Quick Info', 'Parameter Info', 'Complete Word', '-',
    'Toggle Breakpoint', 'Run To Cursor (off)', 'Add Watch... (off)', 'Quick Watch... (off)', '-', 'View Object', '-', 'Ask AI... (off)']);
  entry('Select All').click();
  expect(view.state.selection.main.to - view.state.selection.main.from).toBe(3);
  rightClick(view.contentDOM);
  expect(entries()[0]).toBe('Cut');
  entry('Cut').click();
  await vi.waitFor(() => expect(cw.getSource()).toBe(''));
  view.dispatch({ changes: { from: 0, insert: 'Sub Main()\n  x = 1\nEnd Sub' }, selection: { anchor: 0 } });
  // the right-click puts the caret on the clicked line (jsdom has no layout: the clicked spot is stubbed)
  view.posAtCoords = (() => 14) as typeof view.posAtCoords;
  rightClick(view.contentDOM);
  expect(view.state.selection.main.head).toBe(14);
  entry('Toggle Breakpoint').click();
  expect(cw.breakpointLines()).toEqual([2]);
  ide.setMode('run');
  rightClick(view.contentDOM);
  expect(entries().slice(0, 4)).toEqual(['Cut (off)', 'Copy (off)', 'Paste (off)', 'Select All']);
});
