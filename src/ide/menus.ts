// The nine VB6 menus. Items call named IdeActions; an item without a registered action is disabled, so later
// tasks only have to add `ide.actions.<name> = ...` for their feature to light up its menu item.
import type { MenuDef, MenuItem } from '../ui98/menubar';
import { appTarget } from '../build/appTarget';
import { clipboardHasControls } from './clipboard';
import type { IdeState } from './ideState';
import { projectRemoveTarget } from './projectExplorer';

export type IdeAction = (...args: any[]) => void;
export interface IdeActions { [name: string]: IdeAction }

/** Every action name the shell knows. Later tasks register handlers under these names. */
export const ACTION_NAMES = [
  'newProject', 'openProject', 'recentProjects', 'saveProject', 'saveProjectAs', 'makeApp', 'exit',
  'undo', 'redo', 'cut', 'copy', 'paste', 'delete', 'selectAll', 'find', 'listMembers', 'quickInfo', 'parameterInfo', 'completeWord',
  'toggleOutlining', 'toggleAllOutlining', 'collapseToDefinitions',
  'viewCode', 'viewObject', 'viewImmediate', 'viewLocals', 'viewWatch', 'viewCallStack', 'viewProjectExplorer', 'viewProperties', 'viewToolbox',
  'addForm', 'addMdiForm', 'addModule', 'addClassModule', 'addFile', 'removeItem', 'components', 'projectProperties',
  'alignLefts', 'alignCenters', 'alignRights', 'alignTops', 'alignMiddles', 'alignBottoms',
  'sameWidth', 'sameHeight', 'sameBoth', 'bringToFront', 'sendToBack', 'lockControls',
  'stepInto', 'stepOver', 'stepOut', 'runToCursor', 'toggleBreakpoint', 'clearAllBreakpoints',
  'addWatch', 'editWatch', 'quickWatch', 'setNextStatement', 'showNextStatement',
  'start', 'startFullCompile', 'break', 'end', 'restart', 'askAiAboutRun',
  'askAi', 'aiWizard', 'askAiAboutError', 'runTestFix', 'improveAi', 'aiLog', 'switchAi', 'aiSettings', 'menuEditor', 'spriteDesigner', 'options', 'about',
] as const;
export type IdeActionName = (typeof ACTION_NAMES)[number];

export type EditCommand = 'cut' | 'copy' | 'paste' | 'delete' | 'selectAll';

/**
 * Enabled state of the Edit commands (menu and toolbar). Cut / Copy / Delete need a selection (selected controls in the
 * designer, selected text in code); Paste needs controls on the designer clipboard, or is always on in code (the system
 * clipboard cannot be read cheaply). Without an IdeState everything is enabled.
 */
export function editEnabled(state: IdeState | undefined, cmd: EditCommand): boolean {
  if (!state) return true;
  const v = state.activeView;
  const editable = state.mode === 'design';
  if (v.kind === 'code') {
    const codeEditable = state.mode !== 'run';   // break mode: Edit and Continue
    switch (cmd) {
      case 'copy': return state.codeHasSelection;
      case 'cut': case 'delete': return codeEditable && state.codeHasSelection;
      case 'paste': return codeEditable;
      case 'selectAll': return true;
    }
  }
  if (v.kind === 'designer' && editable) {
    switch (cmd) {
      case 'cut': case 'copy': case 'delete': return state.selection?.formId === v.formId && state.selection.ids.length > 0;
      case 'paste': return clipboardHasControls();
      case 'selectAll': return true;
    }
  }
  return false;
}

/** `breakOnError`: the program is stopped on an unhandled error (enables AI > Ask AI About This Error). */
export function buildMenus(ide: IdeActions, state?: IdeState, o: { breakOnError?: () => boolean } = {}): MenuDef[] {
  const projectName = () => state?.project.name ?? 'Project1';
  const removeLabel = () => `Remove ${(state && projectRemoveTarget(state)?.name) ?? 'Form1'}`;
  const mk = (label: string | (() => string), name: IdeActionName, shortcut?: string, pred?: () => boolean, extra: Partial<MenuItem> = {}): MenuItem => ({
    get label() { return typeof label === 'function' ? label() : label; },
    shortcut,
    id: name,
    action: () => ide[name]?.(),
    enabled: () => !!ide[name] && (pred ? pred() : true),
    ...extra,
  });
  const sep = (): MenuItem => ({ label: '-', separator: true });
  const sub = (label: string, items: MenuItem[]): MenuItem => ({ label, submenu: items });
  const design = () => (state?.mode ?? 'design') === 'design';
  const idle = () => !state?.busy;
  const inCode = () => !state || state.activeView.kind === 'code';
  // Format: design mode with a designer active; Align and Make Same Size need 2 selected controls, Order 1 (VB6 greys them out)
  const inDesigner = () => !state || (design() && state.activeView.kind === 'designer');
  const selected = (min: number) => () => {
    if (!state) return true;
    const v = state.activeView;
    if (!inDesigner() || v.kind !== 'designer' || state.selection?.formId !== v.formId) return false;
    const form = state.project.forms.find(f => f.id === v.formId);
    return state.selection.ids.filter(i => form?.controls.some(c => c.id === i)).length >= min;
  };
  // stepping starts the program in design mode and goes on in break mode; never while it runs
  const canStep = () => idle() && (state?.mode ?? 'design') !== 'run';
  const inBreak = () => !state || state.mode === 'break';

  return [
    { label: 'File', items: [
      mk('New Project', 'newProject', 'Ctrl+N', design),
      mk('New Project with AI Wizard...', 'aiWizard', undefined, () => design() && idle()),
      mk('Open Project...', 'openProject', 'Ctrl+O', design),
      mk('Recent Projects...', 'recentProjects', undefined, design),
      sep(),
      mk('Save Project', 'saveProject', 'Ctrl+S'),
      mk('Save Project As...', 'saveProjectAs'),
      sep(),
      mk(() => `Make ${projectName()}${appTarget().ext}...`, 'makeApp', undefined, () => design() && idle()),
      sep(),
      mk('Exit', 'exit'),
    ] },
    { label: 'Edit', items: [
      // break mode: the code window's own undo (Edit and Continue)
      mk('Undo', 'undo', 'Ctrl+Z', () => (design() && (state?.activeView.kind === 'code' || (state?.stack.canUndo ?? true))) || (state?.mode === 'break' && state.activeView.kind === 'code')),
      mk('Redo', 'redo', 'Ctrl+Y', () => (design() && (state?.activeView.kind === 'code' || (state?.stack.canRedo ?? true))) || (state?.mode === 'break' && state.activeView.kind === 'code')),
      sep(),
      mk('Cut', 'cut', 'Ctrl+X', () => editEnabled(state, 'cut')),
      mk('Copy', 'copy', 'Ctrl+C', () => editEnabled(state, 'copy')),
      mk('Paste', 'paste', 'Ctrl+V', () => editEnabled(state, 'paste')),
      mk('Delete', 'delete', 'Del', () => editEnabled(state, 'delete')),
      sep(),
      mk('Select All', 'selectAll', 'Ctrl+A', () => editEnabled(state, 'selectAll')),
      sep(),
      mk('Find...', 'find', 'Ctrl+F', inCode),
      sep(),
      // IntelliSense: design and break mode; the code editor's keymap handles the keys while it has the focus
      mk('List Members', 'listMembers', 'Ctrl+J', () => inCode() && (state?.mode ?? 'design') !== 'run'),
      mk('Quick Info', 'quickInfo', 'Ctrl+Shift+I', () => inCode() && (state?.mode ?? 'design') !== 'run'),
      mk('Parameter Info', 'parameterInfo', 'Ctrl+Shift+I', () => inCode() && (state?.mode ?? 'design') !== 'run'),
      mk('Complete Word', 'completeWord', 'Ctrl+Space', () => inCode() && (state?.mode ?? 'design') !== 'run'),
      sep(),
      // two-key chords (Visual Studio): the code editor's keymap handles them, bindShortcuts skips them
      sub('Outlining', [
        mk('Toggle Outlining Expansion', 'toggleOutlining', 'Ctrl+M, Ctrl+M', inCode),
        mk('Toggle All Outlining', 'toggleAllOutlining', 'Ctrl+M, Ctrl+L', inCode),
        mk('Collapse to Definitions', 'collapseToDefinitions', 'Ctrl+M, Ctrl+O', inCode),
      ]),
    ] },
    { label: 'View', items: [
      mk('Code', 'viewCode', 'F7'),
      mk('Object', 'viewObject', 'Shift+F7'),
      sep(),
      mk('Immediate Window', 'viewImmediate', 'Ctrl+G'),
      mk('Locals Window', 'viewLocals'),
      mk('Watch Window', 'viewWatch'),
      mk('Call Stack...', 'viewCallStack', 'Ctrl+L', inBreak),
      mk('Project Explorer', 'viewProjectExplorer', 'Ctrl+R'),
      mk('Properties Window', 'viewProperties', 'F4'),
      mk('Toolbox', 'viewToolbox'),
    ] },
    { label: 'Project', items: [
      mk('Add Form', 'addForm', undefined, design),
      mk('Add MDI Form', 'addMdiForm', undefined, () => design() && !state?.project.forms.some(f => f.mdi)),   // one per project (VB6)
      mk('Add Module', 'addModule', undefined, design),
      mk('Add Class Module', 'addClassModule', undefined, design),
      mk('Add File...', 'addFile', 'Ctrl+D', design),
      sep(),
      mk(removeLabel, 'removeItem', undefined, design),
      sep(),
      mk('Components...', 'components', 'Ctrl+T', design),
      sep(),
      mk(() => `${projectName()} Properties...`, 'projectProperties', undefined, design),
    ] },
    { label: 'Format', items: [
      sub('Align', [
        mk('Lefts', 'alignLefts', undefined, selected(2)), mk('Centers', 'alignCenters', undefined, selected(2)),
        mk('Rights', 'alignRights', undefined, selected(2)), mk('Tops', 'alignTops', undefined, selected(2)),
        mk('Middles', 'alignMiddles', undefined, selected(2)), mk('Bottoms', 'alignBottoms', undefined, selected(2)),
      ]),
      sub('Make Same Size', [
        mk('Width', 'sameWidth', undefined, selected(2)), mk('Height', 'sameHeight', undefined, selected(2)), mk('Both', 'sameBoth', undefined, selected(2)),
      ]),
      sub('Order', [mk('Bring to Front', 'bringToFront', 'Ctrl+J', selected(1)), mk('Send to Back', 'sendToBack', 'Ctrl+K', selected(1))]),
      sep(),
      mk('Lock Controls', 'lockControls', undefined, inDesigner, { checked: () => state?.controlsLocked ?? false }),
    ] },
    { label: 'Debug', items: [
      mk('Step Into', 'stepInto', 'F8', canStep),
      mk('Step Over', 'stepOver', 'Shift+F8', canStep),
      mk('Step Out', 'stepOut', 'Ctrl+Shift+F8', () => state?.mode === 'break'),
      mk('Run To Cursor', 'runToCursor', 'Ctrl+F8', () => canStep() && inCode()),
      sep(),
      mk('Add Watch...', 'addWatch'),
      mk('Edit Watch...', 'editWatch', 'Ctrl+W', () => !state || (state.project.watches?.length ?? 0) > 0),
      mk('Quick Watch...', 'quickWatch', 'Shift+F9', () => inBreak() && inCode()),
      sep(),
      mk('Toggle Breakpoint', 'toggleBreakpoint', 'F9', inCode),
      mk('Clear All Breakpoints', 'clearAllBreakpoints', 'Ctrl+Shift+F9', () => state?.hasBreakpoints ?? true),
      sep(),
      mk('Set Next Statement', 'setNextStatement', 'Ctrl+F9', () => inBreak() && inCode()),
      mk('Show Next Statement', 'showNextStatement', undefined, inBreak),
    ] },
    { label: 'Run', items: [
      mk(() => (state?.mode === 'break' ? 'Continue' : 'Start'), 'start', 'F5', () => idle() && (state?.mode ?? 'design') !== 'run'),
      mk('Start With Full Compile', 'startFullCompile', 'Ctrl+F5', () => idle() && (state?.mode ?? 'design') === 'design'),
      mk('Break', 'break', 'Ctrl+Break', () => state?.mode === 'run'),
      mk('End', 'end', undefined, () => (state?.mode ?? 'design') !== 'design'),
      mk('Restart', 'restart', 'Shift+F5', () => idle() && (state?.mode ?? 'design') !== 'design'),
    ] },
    // every AI command in one place: asking, then working on the program by itself, then which AI and how it went
    { label: 'AI', items: [
      mk('Ask AI...', 'askAi', 'Ctrl+I', design),
      mk('Ask AI About This Error...', 'askAiAboutError', undefined, () => state?.mode === 'break' && !!o.breakOnError?.()),
      mk('Ask AI About This Run...', 'askAiAboutRun', undefined, () => idle() && (state?.mode ?? 'design') !== 'design'),
      sep(),
      mk('Test and Fix the Program', 'runTestFix', undefined, () => design() && idle()),
      mk('Improve the Program...', 'improveAi', undefined, () => design() && idle()),
      sep(),
      mk('New Project with AI Wizard...', 'aiWizard', undefined, () => design() && idle()),
      sep(),
      mk('Switch AI Model...', 'switchAi', undefined, idle),
      mk('AI Log...', 'aiLog'),
      mk('AI Settings...', 'aiSettings', undefined, idle),
    ] },
    { label: 'Tools', items: [
      mk('Menu Editor...', 'menuEditor', 'Ctrl+E', inDesigner),
      mk('Sprite Designer...', 'spriteDesigner', undefined, design),
      sep(),
      mk('Options...', 'options'),
    ] },
    { label: 'Help', items: [mk('About VibeBasic...', 'about')] },
  ];
}
