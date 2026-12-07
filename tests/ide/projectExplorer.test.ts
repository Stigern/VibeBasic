// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { IdeState } from '../../src/ide/ideState';
import { addForm, addModule, createProjectExplorer, registerProjectActions, removeItem } from '../../src/ide/projectExplorer';
import { attachContextMenus } from '../../src/ide/contextMenus';
import { buildMenus, type IdeActions } from '../../src/ide/menus';
import { createPropertiesWindow } from '../../src/ide/properties';
import { showProjectProperties } from '../../src/ide/projectDialogs';
import { showOptions } from '../../src/ide/optionsDialog';
import { BrowserBackend } from '../../src/backend/browserBackend';
import { setSpriteCmd } from '../../src/model/commands';
import { messageBox98 } from '../../src/ui98/dialogs';
import { createMenubar } from '../../src/ui98/menubar';

vi.mock('../../src/ui98/dialogs', async orig => ({ ...(await orig<typeof import('../../src/ui98/dialogs')>()), messageBox98: vi.fn() }));
const box = vi.mocked(messageBox98);

let ide: IdeState, host: HTMLElement;
const flush = () => new Promise(r => setTimeout(r, 0));
const labels = () => [...host.querySelectorAll('.pe98-row')].map(r => r.textContent);
const press = (label: string) => { [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === label)!.click(); };
const inputs = () => [...document.querySelectorAll<HTMLInputElement>('.dlg98 input')];

beforeEach(() => {
  box.mockReset(); box.mockResolvedValue(1);
  localStorage.clear();
  ide = new IdeState();
  host = document.createElement('div');
  document.body.replaceChildren(host);
});

test('a command that changes nothing the tree shows keeps its rows (perf); a rename re-renders', () => {
  createProjectExplorer(host, ide);
  const row = () => host.querySelector('.pe98-form');
  const before = row();
  ide.project.forms[0].props.Caption = 'x';
  ide.emit('project');
  expect(row()).toBe(before);
  ide.project.forms[0].name = 'frmMain';
  ide.emit('project');
  expect(row()).not.toBe(before);
  expect(labels()).toContain('frmMain (frmMain)');
});

test('add form names Form2', () => {
  addForm(ide);
  expect(ide.project.forms[1].name).toBe('Form2');
  expect(ide.project.forms[1].props.Caption).toBe('Form2');
});

test('cannot remove last form', () => {
  const before = JSON.stringify(ide.project);
  removeItem(ide, ide.project.forms[0].id);
  expect(JSON.stringify(ide.project)).toBe(before);
  expect(box).toHaveBeenCalledTimes(1);
  expect(box.mock.calls[0][1].buttons).toBe(48);
});

test('removing startup form moves startup; undo restores', () => {
  addForm(ide);
  removeItem(ide, ide.project.forms[0].id);
  expect(ide.project.startupForm).toBe('Form2');
  expect(ide.project.forms.map(f => f.name)).toEqual(['Form2']);
  ide.stack.undo();
  expect(ide.project.startupForm).toBe('Form1');
  expect(ide.project.forms.map(f => f.name)).toEqual(['Form1', 'Form2']);
});

test('require variable declaration adds Option Explicit to new module', () => {
  addModule(ide);
  expect(ide.project.modules[0].code).toBe('');
  ide.options.requireVariableDeclaration = true;
  addModule(ide);
  expect(ide.project.modules[1].name).toBe('Module2');
  expect(ide.project.modules[1].code.startsWith('Option Explicit')).toBe(true);
});

test('tree labels, folders, toggle and refresh', () => {
  createProjectExplorer(host, ide);
  addModule(ide);
  expect(labels()).toEqual(['Project1 (Project1.vbb)', 'Forms', 'Form1 (Form1)', 'Modules', 'Module1 (Module1)']);
  ide.filePath = '/tmp/My.vbb';
  ide.emit('project');
  expect(labels()[0]).toBe('Project1 (My.vbb)');
  [...host.querySelectorAll<HTMLButtonElement>('.pe98-btn')].find(b => b.textContent === 'Toggle Folders')!.click();
  expect(labels()).toEqual(['Project1 (My.vbb)', 'Form1 (Form1)', 'Module1 (Module1)']);
});

test('selecting a row selects the form; context menu removes it', () => {
  const actions: IdeActions = {};
  registerProjectActions(ide, actions, { mdiHost: host });
  const detach = attachContextMenus(document, { menus: buildMenus(actions, ide), state: ide, actions });
  host.classList.add('ide98-project');
  createProjectExplorer(host, ide);
  addForm(ide);
  const row = host.querySelector<HTMLElement>('.pe98-form[data-id]')!;
  row.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  expect(ide.selection?.formId).toBe(ide.project.forms[0].id);
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
  const items = [...document.querySelectorAll('.popup98-menu > .menu98-item')].map(i => i.classList.contains('sep') ? '-' : i.querySelector('.menu98-label')!.textContent);
  expect(items).toEqual(['View Code', 'View Object', 'Properties', '-', 'Add', '-', 'Remove Form1', '-', 'Hide']);
  [...document.querySelectorAll<HTMLElement>('.popup98-menu > .menu98-item')].find(i => i.textContent?.includes('Remove Form1'))!.click();
  detach();
  expect(ide.project.forms.map(f => f.name)).toEqual(['Form2']);
  expect(labels()).toContain('Form2 (Form2)');
});

test('Project > Remove targets the selected sprite and Undo restores it', () => {
  const actions: IdeActions = {};
  registerProjectActions(ide, actions, { mdiHost: host });
  createProjectExplorer(host, ide);
  addForm(ide);
  ide.stack.execute(setSpriteCmd('player', 'sprite:hero'));
  ide.stack.execute(setSpriteCmd('coin', 'sprite:coin'));
  const bar = document.createElement('div');
  document.body.appendChild(bar);
  createMenubar(bar, buildMenus(actions, ide));

  const sprite = [...host.querySelectorAll('.pe98-sprite')].find(row => row.textContent === '@player')!;
  sprite.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const project = [...bar.querySelectorAll<HTMLElement>('.mb98-top')].find(item => item.textContent === 'Project')!;
  project.click();
  const remove = [...bar.querySelectorAll<HTMLElement>('.menu98-label')].find(item => item.textContent?.startsWith('Remove '))!;
  remove.click();

  expect(ide.project.forms.map(f => f.name)).toEqual(['Form1', 'Form2']);
  expect(remove.textContent).toBe('Remove @player');
  expect(ide.project.sprites).toEqual({ coin: 'sprite:coin' });
  expect(labels()).not.toContain('@player');
  ide.stack.undo();
  expect(ide.project.sprites).toEqual({ player: 'sprite:hero', coin: 'sprite:coin' });
  expect(labels()).toContain('@player');
});

test('the Explorer tooltip follows a sprite look through save, Undo and Redo', () => {
  createProjectExplorer(host, ide);
  const tooltip = () => host.querySelector<HTMLElement>('.pe98-sprite')!.title;
  ide.stack.execute(setSpriteCmd('player', 'sprite:hero'));
  expect(tooltip()).toContain('sprite:hero');
  ide.stack.execute(setSpriteCmd('player', 'sprite:coin'));
  expect(tooltip()).toContain('sprite:coin');
  ide.stack.undo();
  expect(tooltip()).toContain('sprite:hero');
  ide.stack.redo();
  expect(tooltip()).toContain('sprite:coin');
});

test('project properties: invalid name rejected, valid change is one undo step', async () => {
  addForm(ide);
  const p = showProjectProperties(ide);
  inputs()[0].value = '1bad';
  press('OK');
  await flush();
  expect(box.mock.calls[0][1]).toMatchObject({ prompt: 'Invalid property value', buttons: 48 });
  expect(document.querySelector('.dlg98')).not.toBeNull();
  inputs()[0].value = 'MyProj';
  inputs()[2].value = 'My App';
  press('OK');
  await p;
  expect(ide.project).toMatchObject({ name: 'MyProj', title: 'My App' });
  ide.stack.undo();
  expect(ide.project).toMatchObject({ name: 'Project1', title: '' });
});

test('project properties: Startup Object Sub Main and the Make tab fields, one undo step', async () => {
  const p = showProjectProperties(ide);
  const row = (label: string) => [...document.querySelectorAll<HTMLElement>('.dlg98 .dlgform98-row')].find(r => r.firstElementChild?.textContent === label)!;
  const set = (label: string, v: string, i = 0) => { const el = row(label).querySelectorAll('input')[i]; el.value = v; el.dispatchEvent(new Event('change')); };
  set('Startup Object:', 'Sub Main');
  [...document.querySelectorAll<HTMLElement>('.dlg98 .tabs98-tab')].find(t => t.textContent === 'Make')!.click();
  set('Version Number:', '2', 0);
  set('Version Number:', '5', 2);
  set('Version Information:', 'Company Name');
  const value = row('Value:').querySelector('input')!;
  value.value = 'Acme'; value.dispatchEvent(new Event('input'));
  set('File Types:', '*.kalk, TXT');
  set('Command Line Arguments:', '/x a.txt');
  set('Conditional Compilation Arguments:', 'BETA = 1');
  press('OK');
  await p;
  expect(ide.project).toMatchObject({
    subMain: true, startupForm: 'Form1', fileTypes: ['kalk', 'txt'], commandLine: '/x a.txt', condComp: 'BETA = 1',
    versionInfo: { major: 2, minor: 0, revision: 5, companyName: 'Acme' },
  });
  ide.stack.undo();
  expect(ide.project.subMain ?? ide.project.versionInfo ?? ide.project.commandLine ?? ide.project.fileTypes).toBeUndefined();
});

test('project properties: OK with nothing changed adds no undo step, whatever the key order of versionInfo', async () => {
  ide.project.versionInfo = { companyName: 'Acme', revision: 3, minor: 2, major: 1, autoIncrement: false };
  const p = showProjectProperties(ide);
  press('OK');
  await p;
  expect(ide.stack.canUndo).toBe(false);
  expect(ide.stack.isDirty).toBe(false);
});

test('options: OK updates ide.options, emits and saves; Cancel changes nothing', async () => {
  const be = new BrowserBackend();
  const onOpt = vi.fn();
  ide.on('options', onOpt);
  let p = showOptions(ide, be);
  press('Cancel');
  await p;
  expect(onOpt).not.toHaveBeenCalled();

  p = showOptions(ide, be);
  const cbs = [...document.querySelectorAll<HTMLInputElement>('.dlg98 input[type=checkbox]')];
  // 98.css draws a check box only as `input + label[for=id]` (a box inside its label is invisible)
  for (const cb of cbs) expect(cb.nextElementSibling?.matches(`label[for="${cb.id}"]`), cb.id).toBe(true);
  cbs[1].checked = true;                       // Require Variable Declaration
  [...document.querySelectorAll<HTMLElement>('.tabs98-tab')].find(t => t.textContent === 'General')!.click();
  const nums = inputs().filter(i => i.type === 'text');
  nums[0].value = '0';                         // invalid grid width
  press('OK');
  await flush();
  expect(box).toHaveBeenCalledTimes(1);
  expect(ide.options.requireVariableDeclaration).toBe(false);
  nums[0].value = '240';
  press('OK');
  await p;
  expect(ide.options).toMatchObject({ requireVariableDeclaration: true, gridWidth: 240, gridHeight: 120 });
  expect(onOpt).toHaveBeenCalledTimes(1);
  expect(await be.loadSettings<{ gridWidth: number }>('ide')).toMatchObject({ gridWidth: 240 });
});

test('removing a form clears a selection pointing at it', () => {
  addForm(ide);
  const f2 = ide.project.forms[1].id;
  ide.setSelection({ formId: f2, ids: [] });
  removeItem(ide, f2);
  expect(ide.selection).toBeNull();
});

test('a module selected in the Project Explorer shows its (Name) in the Properties window and can be renamed (review08 #3)', async () => {
  const props = document.createElement('div');
  document.body.append(props);
  createProjectExplorer(host, ide);
  createPropertiesWindow(props, ide);
  addModule(ide);
  const m = ide.project.modules[0];
  ide.setSelection({ formId: ide.project.forms[0].id, ids: [] });
  expect(props.querySelector('.cb98-input')).toHaveProperty('value', 'Form1 Form');
  (host.querySelector(`.pe98-row[data-id="${m.id}"]`) as HTMLElement).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  const nameRow = () => props.querySelector('.pw98-row[data-prop="(Name)"]') as HTMLElement;
  expect(props.querySelector('.cb98-input')).toHaveProperty('value', 'Module1 Module');
  expect([...props.querySelectorAll('.pw98-row')].map(r => (r as HTMLElement).dataset.prop)).toEqual(['(Name)']);
  const enter = (text: string) => {
    nameRow().click();
    const input = nameRow().querySelector('.pw98-editor') as HTMLInputElement;
    input.value = text;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };
  enter('modMath');
  expect(m.name).toBe('modMath');
  expect(props.querySelector('.cb98-input')).toHaveProperty('value', 'modMath Module');
  enter('Form1');                     // clashes with the form
  await flush();
  expect(m.name).toBe('modMath');
  expect(box).toHaveBeenCalled();
  ide.stack.undo();
  expect(m.name).toBe('Module1');
  ide.setSelection({ formId: ide.project.forms[0].id, ids: [] });   // a form selection shows the form again
  expect(props.querySelector('.cb98-input')).toHaveProperty('value', 'Form1 Form');
});

test('Add Class Module makes Class1 (Instancing 1) in a Class Modules folder; the Properties window shows Instancing', () => {
  createProjectExplorer(host, ide);
  addModule(ide, undefined, 'class');
  expect(ide.project.modules[0]).toMatchObject({ name: 'Class1', kind: 'class', instancing: 1 });
  expect(labels().slice(-2)).toEqual(['Class Modules', 'Class1 (Class1)']);
  const props = document.createElement('div');
  document.body.appendChild(props);
  createPropertiesWindow(props, ide);
  ide.explorerItemId = ide.project.modules[0].id;
  ide.setSelection(null);
  expect([...props.querySelectorAll('.pw98-row')].map(r => r.textContent)).toEqual(['(Name)Class1', 'Instancing1 - Private']);
});

test('keyboard focus navigates selectable project entries and opens a module', () => {
  const explorer = createProjectExplorer(host, ide, { mdiHost: host });
  addModule(ide);
  addModule(ide, undefined, 'class');
  explorer.select(ide.project.forms[0].id);
  explorer.focus();
  const tree = document.activeElement!;
  const key = (key: string) => tree.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  key('ArrowDown');
  expect(explorer.selected()).toBe(ide.project.modules[0].id);
  key('End');
  expect(explorer.selected()).toBe(ide.project.modules[1].id);
  expect(document.getElementById(tree.getAttribute('aria-activedescendant')!)?.textContent).toContain('Class1');
  key('ArrowUp');
  key('Enter');
  expect(ide.activeView).toEqual({ kind: 'code', itemId: ide.project.modules[0].id });
  expect(host.querySelector('.cm-editor')).not.toBeNull();
});
