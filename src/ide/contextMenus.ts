// Right-click menus of the IDE, as VB6 had them: the Toolbox, the Project Explorer, the form designer and the code window.
// One listener on the document replaces the WebView's own context menu (Back, Reload, Inspect...) everywhere in the IDE;
// text fields keep it (Cut / Copy / Paste), and a window that draws its own menu (the Locals and Watches windows) or
// suppresses it (a running program's form) says so with preventDefault, which this listener respects.
// The entries are the menu bar's own items (found by their action name), so labels, shortcuts and greying match it.
import type { MenuDef, MenuItem } from '../ui98/menubar';
import { popupMenu, type PopupItem } from '../ui98/popup';
import type { IdeState } from './ideState';
import type { PaneName } from './layout';
import type { IdeActionName, IdeActions } from './menus';

export interface ContextMenuEnv {
  menus: MenuDef[];
  state: IdeState;
  actions: IdeActions;
  /** The Toolbox's Dockable entry: checked while docked; choosing it floats or docks the Toolbox. */
  toolbox?: { isDocked(): boolean; setDocked(docked: boolean): void };
  /** The Hide entry of the tool windows. */
  hidePane?: (name: PaneName) => void;
}

const SEP: PopupItem = { separator: true };

function findItem(items: MenuItem[], id: string): MenuItem | undefined {
  for (const it of items) {
    if (it.id === id) return it;
    const sub = it.submenu && findItem(it.submenu, id);
    if (sub) return sub;
  }
  return undefined;
}

/** The menu bar's item for an action (same shortcut and enabled / checked state), optionally under a VB6 context-menu label. */
export function commandItem(menus: MenuDef[], id: IdeActionName, label?: string): MenuItem {
  let found: MenuItem | undefined;
  for (const m of menus) if ((found = findItem(m.items, id))) break;
  if (!found) return { label: label ?? id, enabled: () => false };
  if (label === undefined) return found;
  return { label, shortcut: found.shortcut, action: found.action, enabled: found.enabled, checked: found.checked, id: found.id };
}

/** An entry the IDE does not support yet: shown greyed out, so the menu reads like VB6's. */
const unsupported = (label: string): MenuItem => ({ label, enabled: () => false });

/** Toolbox: Components... (Project > Components), Add Tab... (no tabs yet), Dockable, Hide. */
export function toolboxMenu(env: ContextMenuEnv): PopupItem[] {
  const { menus, toolbox, hidePane } = env;
  return [
    commandItem(menus, 'components'),
    SEP,
    unsupported('Add Tab...'),
    SEP,
    { label: 'Dockable', checked: () => toolbox?.isDocked() ?? true, enabled: () => !!toolbox, action: () => toolbox?.setDocked(!toolbox.isDocked()) },
    { label: 'Hide', enabled: () => !!hidePane, action: () => hidePane?.('toolbox') },
  ];
}

/** Project > Add's items, the Add submenu of the Project Explorer. */
const addSubmenu = (menus: MenuDef[]): MenuItem => ({
  label: 'Add',
  submenu: [
    commandItem(menus, 'addForm', 'Form'), commandItem(menus, 'addMdiForm', 'MDI Form'),
    commandItem(menus, 'addModule', 'Module'), commandItem(menus, 'addClassModule', 'Class Module'),
    { label: '-', separator: true },
    commandItem(menus, 'addFile', 'File...'),
  ],
});

/**
 * Project Explorer. On a form or module (`itemId`): View Code, View Object, Properties, Add, Remove <name>, Hide; on the
 * project, a folder or the empty part: Project Properties, Add, Save Project (As), Hide.
 */
export function explorerMenu(env: ContextMenuEnv, itemId: string | null): PopupItem[] {
  const { menus, state, actions, hidePane } = env;
  const hide: MenuItem = { label: 'Hide', enabled: () => !!hidePane, action: () => hidePane?.('project') };
  const item = itemId ? [...state.project.forms, ...state.project.modules].find(i => i.id === itemId) : undefined;
  if (!item) {
    return [
      commandItem(menus, 'projectProperties'),
      SEP, addSubmenu(menus),
      SEP, commandItem(menus, 'saveProject'), commandItem(menus, 'saveProjectAs'),
      SEP, hide,
    ];
  }
  const id = item.id;
  const isForm = state.project.forms.some(f => f.id === id);
  return [
    { label: 'View Code', enabled: () => !!actions.viewCode, action: () => actions.viewCode?.(id) },
    { label: 'View Object', enabled: () => isForm && !!actions.viewObject, action: () => actions.viewObject?.(id) },
    commandItem(menus, 'viewProperties', 'Properties'),
    SEP, addSubmenu(menus),
    SEP, { label: `Remove ${item.name}`, enabled: () => state.mode === 'design' && !!actions.removeItem, action: () => actions.removeItem?.(id) },
    SEP, hide,
  ];
}

/** Form designer. On selected controls: Cut, Copy, Paste, Delete, Bring to Front, Send to Back, View Code, Properties;
 *  on the form: View Code, Menu Editor..., Lock Controls, Paste, Properties. */
export function designerMenu(env: ContextMenuEnv): PopupItem[] {
  const { menus, state } = env;
  const v = state.activeView;
  const onControls = v.kind === 'designer' && state.selection?.formId === v.formId && state.selection.ids.length > 0;
  const c = (id: IdeActionName, label?: string) => commandItem(menus, id, label);
  if (onControls) {
    return [
      c('cut'), c('copy'), c('paste'), c('delete'),
      SEP, c('bringToFront'), c('sendToBack'),
      SEP, c('viewCode', 'View Code'),
      SEP, c('viewProperties', 'Properties'),
    ];
  }
  return [
    c('viewCode', 'View Code'), c('menuEditor'), c('lockControls'),
    SEP, c('paste'),
    SEP, c('viewProperties', 'Properties'),
  ];
}

// The editor supplies a breakpoint command for the clicked line, which may be different from the caret's line.
const codeMenuBreakpoints = new WeakMap<MouseEvent, () => void>();
export function setCodeMenuBreakpoint(event: MouseEvent, toggle: () => void): void {
  codeMenuBreakpoints.set(event, toggle);
}

/** Code window: the Edit commands, IntelliSense, breakpoint and watch commands, View Object and Ask AI.... */
export function codeMenu(env: ContextMenuEnv, toggleBreakpoint?: () => void): PopupItem[] {
  const c = (id: IdeActionName, label?: string) => commandItem(env.menus, id, label);
  const breakpoint = c('toggleBreakpoint');
  return [
    c('cut'), c('copy'), c('paste'), c('selectAll'),
    SEP, c('listMembers'), c('quickInfo'), c('parameterInfo'), c('completeWord'),
    SEP, toggleBreakpoint ? { ...breakpoint, action: toggleBreakpoint } : breakpoint, c('runToCursor'), c('addWatch'), c('quickWatch'),
    SEP, c('viewObject', 'View Object'),
    SEP, c('askAi'),
  ];
}

/** The IDE menu for a right-click on `target`, or null where VB6 showed none. */
export function contextMenuFor(env: ContextMenuEnv, target: Element, event?: MouseEvent): PopupItem[] | null {
  if (target.closest('.ide98-toolbox')) return toolboxMenu(env);
  if (target.closest('.ide98-project')) {
    const row = target.closest<HTMLElement>('.pe98-row');
    return explorerMenu(env, row?.dataset.id ?? null);
  }
  if (target.closest('.cw-editor')) return codeMenu(env, event && codeMenuBreakpoints.get(event));
  if (target.closest('.dsg-stage')) return designerMenu(env);
  return null;
}

const TEXT_INPUTS = new Set(['', 'text', 'search', 'number', 'password', 'email', 'url', 'tel']);

/** A field where the WebView's own menu (Cut / Copy / Paste / Select All) is the right one; not the code editor. */
export function isTextField(el: Element): boolean {
  if (el.closest('.cw-editor')) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return TEXT_INPUTS.has((el.getAttribute('type') ?? '').toLowerCase());
  return (el as HTMLElement).isContentEditable === true;
}

/** Replaces the WebView's context menu with the IDE's menus in `doc` (see the file comment). Returns a function that removes it. */
export function attachContextMenus(doc: Document, env: ContextMenuEnv): () => void {
  const onContext = (e: MouseEvent) => {
    if (e.defaultPrevented) return;
    // a development build keeps the WebView's menu on Shift+right-click, for Inspect
    if (import.meta.env?.DEV && e.shiftKey) return;
    const t = e.target instanceof Element ? e.target : (e.target as Node | null)?.parentElement ?? null;
    if (t && isTextField(t)) return;
    e.preventDefault();
    const items = t ? contextMenuFor(env, t, e) : null;
    if (items) popupMenu(doc, e.clientX, e.clientY, items);
  };
  doc.addEventListener('contextmenu', onContext);
  return () => doc.removeEventListener('contextmenu', onContext);
}
