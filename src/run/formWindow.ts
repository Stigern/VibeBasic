// Renders one form of the running program and maps DOM events to FromWindow messages (and ToWindow patches to the DOM).
// Shared by the inline host (tests, browser) and the real Tauri form windows (form.html).
//
// A picture whose asset key is a data URL (LoadPicture at run time) is shown from that URL.
// If `root.dataset.vbWindow` is set, root fills a native window: size changes of root resize the form and send `resized`.

import { renderFormSurface, type ControlView, type FormSurface } from '../controls/render';
import type { MenuBarHost } from '../controls/menuBar';
import { isGameType } from '../model/game';
import { isMenu } from '../model/menus';
import { keyLetter } from '../model/menuShortcuts';
import { createMdiWorkspace, type MdiWorkspace } from './mdiWorkspace';
import { encodeRuns, readRuns } from '../controls/richText';
import { ribbonClick } from '../model/sheridan';
import { userClickButton } from '../model/toolbar';
import type { ControlDef, PropValue } from '../model/types';
import { domText, vbPos, vbText } from '../controls/textPos';
import { GfxLayer } from '../gfx/dom';
import { parseMnemonic } from '../ui98/dom';
import { installDragDrop, type FileDrag } from './dragDrop';
import { ensureDblClick } from './dblClick';
import type { FormSnapshot, FromWindow, ToWindow } from './protocol';
import { isAltGr, isMac } from '../platform';

type Props = Record<string, PropValue>;
type Target = { id: string; def: ControlDef | null };

const CLICK_TYPES = new Set(['CommandButton', 'Label', 'Image', 'PictureBox', 'Frame', 'StatusBar', 'Toolbar', 'DTPicker', 'MSChart', 'TreeView', 'ListView', 'MSFlexGrid', 'RichTextBox', 'DataGrid', 'SSPanel', 'SSFrame', 'SSCommand', 'CoolBar', 'Animation']);   // Calendar raises its own Click
/** Alt+letter presses these (their Caption's &), or moves the focus to the next control in tab order (a Label's or Frame's). */
const ACCEL_CLICK = new Set(['CommandButton', 'CheckBox', 'OptionButton', 'SSCommand', 'SSCheck', 'SSOption', 'SSRibbon']);
const ACCEL_FOCUS = new Set(['Label', 'Frame', 'SSFrame']);
/** The controls a mouse press focuses by hand: WebKit does not focus a button or check box on a click, VB6 does (GotFocus, Validate). */
const CLICK_FOCUS = new Set(['CommandButton', 'CheckBox', 'OptionButton']);
const KEY_CODES: Record<string, number> = {
  Backspace: 8, Tab: 9, Enter: 13, Escape: 27, ' ': 32, PageUp: 33, PageDown: 34, End: 35, Home: 36,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Insert: 45, Delete: 46,
};

function vbKeyCode(e: KeyboardEvent): number {
  if (e.keyCode) return e.keyCode;
  if (KEY_CODES[e.key] !== undefined) return KEY_CODES[e.key];
  if (/^F\d+$/.test(e.key)) return 111 + Number(e.key.slice(1));
  return e.key.length === 1 ? e.key.toUpperCase().charCodeAt(0) : 0;
}
const shiftBits = (e: MouseEvent | KeyboardEvent): number => (e.shiftKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.altKey ? 4 : 0);
const CTRL_PUNCT: Record<string, number> = { '[': 27, '\\': 28, ']': 29 };
/** KeyAscii for the keys that raise KeyPress: typable characters, Enter, Backspace, Escape (27) and Ctrl+A .. Ctrl+Z (1 .. 26),
 *  Ctrl+[ \ ] (27 .. 29). Cmd combinations are the menus' (none). */
function keyAscii(e: KeyboardEvent): number | null {
  if (e.isComposing || e.metaKey) return null;
  if (e.key === 'Escape') return 27;
  if (e.ctrlKey) {
    if (e.altKey) return isAltGr(e) ? e.key.charCodeAt(0) : null;
    if (/^[a-z]$/i.test(e.key)) return e.key.toUpperCase().charCodeAt(0) - 64;
    return CTRL_PUNCT[e.key] ?? null;
  }
  if (e.key === 'Enter') return 13;
  if (e.key === 'Backspace') return 8;
  return e.key.length === 1 ? e.key.charCodeAt(0) : null;
}
/** Windows: a bare Alt the page leaves alone goes on to the window's system menu, which then takes the keys (the form's menu bar
 *  and the Alt+letter accelerators are the page's own). AltGr (Ctrl+Alt) is left alone. */
function keepAltFromSystem(e: KeyboardEvent): void {
  if (!isMac() && e.key === 'Alt' && !e.ctrlKey) e.preventDefault();
}
/** A KeyAscii that puts something in a text field (the control characters of Escape and Ctrl+letter do not). */
const typable = (ascii: number): boolean => ascii >= 32 || ascii === 8 || ascii === 13;

/** One RichTextBox change of an RtfOps list (props in the order the program set them). */
function parseOp(o: string): Props {
  try { const v: unknown = JSON.parse(o); return v && typeof v === 'object' ? v as Props : {}; } catch { return {}; }
}

function isTextField(el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && (el.type === 'text' || el.type === 'password'));
}

export interface MountedForm {
  receive(m: ToWindow): void;
  dispose(): void;
  readonly surface: FormSurface;
  /** The form's own menu events (an MDI form's window shows a child's menus with it). */
  readonly menuHost: MenuBarHost;
  /** Sets the form's outer size (twips) as the user would (an MDI child resized in its workspace); `report`: resized. */
  resize(width: number, height: number, report: boolean): void;
}

/** `mdiChild`: the form is an MDI child shown in its MDI form's workspace (mdiWorkspace.ts): no menu bar of its own (its menus show
 *  in the MDI form's), and the menu keys are the MDI form's. A snapshot of the MDI form (`form.mdi`) gets the workspace. */
export function mountFormWindow(root: HTMLElement, s: FormSnapshot, post: (m: FromWindow) => void, opts: { mdiChild?: boolean } = {}): MountedForm {
  // menus: a menu with items raises its Click (when it has code) and opens once that has run; a chosen item raises its Click
  const menuWaits = new Map<number, () => void>();
  /** MDI form: the host of the menus the bar shows when they are not (only) the form's own (an active child's, the Window list). */
  let barHost: MenuBarHost | null = null;
  /** MDI form: the workspace, and " - [Child]" after the caption while the active child is maximized. */
  let mdi: MdiWorkspace | null = null;
  let captionSuffix: string | null = null;
  const menu: MenuBarHost = {
    beforeOpen: id => {
      if (blocked || !handles(id, 'Click')) return;
      const requestId = ++reqSeq;
      return new Promise<void>(r => { menuWaits.set(requestId, r); send({ t: 'event', id, event: 'Click', args: [], requestId }); });
    },
    choose: id => { if (!blocked) emit(id, 'Click'); },
  };
  const surface = renderFormSurface(s.form, 'run', ref => s.assets[ref.asset] ?? (ref.asset.startsWith('data:') ? ref.asset : null), {
    menu: { beforeOpen: id => (barHost ?? menu).beforeOpen?.(id), choose: id => (barHost ?? menu).choose(id) },
    hideMenuBar: opts.mdiChild, onLayout: () => mdi?.relayout(), dragRegion: root.dataset.vbWindow !== undefined && !opts.mdiChild,
  });
  surface.el.tabIndex = -1;   // so keys reach the form's listeners when no control has focus
  surface.el.style.outline = 'none';
  root.appendChild(surface.el);
  ensureDblClick(root.ownerDocument);
  const ac = new AbortController();
  const on = <T extends Event>(type: string, fn: (e: T) => void) =>
    surface.el.addEventListener(type, fn as EventListener, { signal: ac.signal });

  const defs = new Map<string, ControlDef>(s.form.controls.map(d => [d.id, d]));
  const state = new Map<string, Props>(s.form.controls.map(d => [d.id, { ...d.props }]));
  const formState: Props = { ...s.form.props };
  let blocked = false;
  let disposed = false;
  let overlay: HTMLElement | null = null;
  let reqSeq = 0;
  const pending = new Map<number, { rest: string[]; el: EventTarget | null }>();

  const handles = (id: string, ev: string): boolean => s.handled[id]?.includes(ev) ?? false;
  const propsOf = (id: string): Props => (id === 'form' ? formState : state.get(id) ?? {});

  // --- tab order: TabIndex per container, containers depth first (render.ts resets tabIndex on every update) ---
  let tabRank = new Map<string, number>();
  function computeTabOrder(): void {
    const kids = new Map<string | null, ControlDef[]>();
    for (const d of defs.values()) {
      const p = d.parentId !== null && defs.has(d.parentId) ? d.parentId : null;
      (kids.get(p) ?? kids.set(p, []).get(p)!).push(d);
    }
    const num = (d: ControlDef) => { const v = state.get(d.id)?.TabIndex; return typeof v === 'number' ? v : 0; };
    tabRank = new Map();
    const walk = (p: string | null): void => {
      for (const d of (kids.get(p) ?? []).slice().sort((a, b) => num(a) - num(b))) { tabRank.set(d.id, tabRank.size + 1); walk(d.id); }
    };
    walk(null);
  }
  function retab(id: string): void {
    if (tabsDirty) return;   // retabTabs does them all
    const ie = surface.views.get(id)?.inputEl;
    if (ie && ie.tabIndex >= 0 && tabRank.has(id)) ie.tabIndex = tabRank.get(id)!;
  }
  /** A new tab order is due: worked out once for a batch of changes (Load Name(i) in a loop), at the latest in a microtask. */
  let tabsDirty = false;
  function tabsChanged(): void {
    if (tabsDirty) return;
    tabsDirty = true;
    queueMicrotask(() => { if (!disposed) tabOrder(); });
  }
  /** The tab rank of every control (worked out first when it changed), the inputs' tabIndex set to it. */
  function tabOrder(): Map<string, number> {
    if (tabsDirty) {
      computeTabOrder();
      tabsDirty = false;
      for (const k of defs.keys()) retab(k);
    }
    return tabRank;
  }
  /** Applies props to the mirror and the DOM (also keeps text typed by the user across rebuilds of the control). The user's own
   *  TextBox selection (`fromUser`) is already in the field: it goes to the mirror only (selecting again would lose its direction). */
  function apply(id: string, props: Props, fromUser = false): void {
    if ('GfxOps' in props) {   // drawing (Form, PictureBox): to its canvas, not a property
      const { GfxOps: gfx, ...rest } = props;
      if (Array.isArray(gfx)) layerOf(id)?.push(gfx);
      if (!Object.keys(rest).length) return;
      props = rest;
    }
    const { RtfOps: ops, ...plain } = props;
    Object.assign(propsOf(id), plain);
    if (Array.isArray(ops)) for (const o of ops) Object.assign(propsOf(id), parseOp(o));   // the mirror ends where the replay ends
    if (id === 'form' && captionSuffix && 'Caption' in props) props = { ...props, Caption: String(props.Caption ?? '') + captionSuffix };
    if (fromUser && isTextBox(id) && ('SelStart' in props || 'SelLength' in props)) {
      const { SelStart: _s, SelLength: _l, ...rest } = props;
      props = rest;
    }
    surface.update(id, props);
    if ('DragIcon' in props) dnd.dragIconChanged(id);
    if (id === 'form') return;
    if ('TabIndex' in props) tabsChanged(); else retab(id);
  }
  computeTabOrder();
  for (const id of defs.keys()) retab(id);

  // --- drawing: one canvas layer per Form / PictureBox, made on its first op ---
  const layers = new Map<string, GfxLayer>();
  const resolveAsset = (src: string): string | null => s.assets[src] ?? (src.startsWith('data:') ? src : null);
  function layerOf(id: string): GfxLayer | null {
    let l = layers.get(id);
    if (l) return l;
    const host = id === 'form' ? surface.drawLayer : surface.views.get(id)?.childHost?.querySelector<HTMLElement>(':scope > .draw-layer');
    if (!host) return null;
    layers.set(id, l = new GfxLayer(host, resolveAsset));
    return l;
  }
  for (const [id, ops] of Object.entries(s.gfx ?? {})) layerOf(id)?.push(ops);

  // --- TextBox selection ---
  // The user's caret and selection reach the run session as state only when they differ from what it knows, and only before the
  // next message (an event that may read SelStart) or after a pause: moving the caret sends nothing while nothing can read it.
  const selDirty = new Set<string>();
  let selTimer: ReturnType<typeof setTimeout> | null = null;
  const isTextBox = (id: string): boolean => defs.get(id)?.type === 'TextBox';
  /** SelStart / SelLength of a TextBox field in VB characters (`vb`: the text the field shows). */
  function selOf(id: string, vb?: string): Props | null {
    const el = viewOf(id)?.inputEl ?? null;
    if (!isTextField(el)) return null;
    const multi = el instanceof HTMLTextAreaElement, cur = propsOf(id).Text;
    const t = vb ?? (typeof cur === 'string' && domText(cur, multi) === el.value ? cur : vbText(el.value, multi));
    const a = vbPos(t, el.selectionStart ?? 0, multi), b = vbPos(t, el.selectionEnd ?? 0, multi);
    return { SelStart: a, SelLength: b - a };
  }
  function flushSel(): void {
    if (selTimer) { clearTimeout(selTimer); selTimer = null; }
    for (const id of selDirty) {
      const sel = selOf(id), cur = propsOf(id);
      if (sel && (sel.SelStart !== (cur.SelStart ?? 0) || sel.SelLength !== (cur.SelLength ?? 0))) { Object.assign(cur, sel); post({ t: 'state', id, props: sel }); }
    }
    selDirty.clear();
  }
  function markSel(e: Event): void {
    const tg = targetOf(e.target);
    if (blocked || !tg || !isTextBox(tg.id) || e.target !== viewOf(tg.id)?.inputEl) return;
    selDirty.add(tg.id);
    if (selTimer) clearTimeout(selTimer);
    selTimer = setTimeout(() => { selTimer = null; if (!disposed) flushSel(); }, 150);
  }
  // capture: marked before the KeyUp / MouseUp / GotFocus of the same event is sent
  for (const type of ['select', 'keyup', 'mouseup', 'focusin']) surface.el.addEventListener(type, markSel, { capture: true, signal: ac.signal });

  // --- sending ---
  function send(m: FromWindow): void {
    if (selDirty.size) flushSel();
    post(m);
  }
  /** `event` only when the event has code; changed state always (on the event, or alone). */
  function emit(id: string, event: string, args: (number | string)[] = [], st?: Props): void {
    if (st) apply(id, st, true);
    if (handles(id, event)) send({ t: 'event', id, event, args, ...(st ? { state: st } : {}) });
    else if (st && id !== 'form') send({ t: 'state', id, props: st });
  }

  function targetOf(t: EventTarget | null): Target | null {
    if (!(t instanceof Node) || inChild(t)) return null;
    const el = (t instanceof Element ? t : t.parentElement)?.closest<HTMLElement>('[data-control-id]');
    if (el && surface.el.contains(el)) { const id = el.dataset.controlId!; return { id, def: defs.get(id) ?? null }; }
    return surface.clientEl.contains(t) ? { id: 'form', def: null } : null;
  }
  /** Like targetOf(e.target), but also for a click whose target a handler has already replaced (a list or grid repaints on click). */
  function clickTarget(e: Event): Target | null {
    if (e.target instanceof Node && e.target.isConnected) return targetOf(e.target);
    const el = e.composedPath().find((n): n is HTMLElement => n instanceof HTMLElement && n.dataset?.controlId !== undefined && surface.el.contains(n));
    return el ? targetOf(el) : null;
  }
  const viewOf = (id: string): ControlView | undefined => surface.views.get(id);
  const usable = (id: string): boolean => { const p = propsOf(id); return p.Enabled !== false && p.Visible !== false; };

  // --- clicks ---
  on<MouseEvent>('click', e => {
    const closeBtn = (e.target as Element).closest?.('.title-bar-controls button[aria-label="Close"]');
    if (closeBtn) { if (!blocked) send({ t: 'closeRequest' }); return; }
    const tg = clickTarget(e);
    if (blocked || !tg || dnd.eatClick()) return;
    // the focus is moving to this control and the Validate event of the control it leaves has not answered: Cancel eats the click
    if (validation) { validation.held.push(() => clicked(tg)); return; }
    clicked(tg);
  });
  function clicked(tg: Target): void {
    if (tg.id === 'form') { emit('form', 'Click'); return; }
    const type = tg.def!.type;
    if (!usable(tg.id)) return;
    if (CLICK_TYPES.has(type)) emit(tg.id, 'Click');
    else if (type === 'CheckBox') {
      const v = state.get(tg.id)!.Value;
      emit(tg.id, 'Click', [], { Value: v === 1 || v === true ? 0 : 1 });
    } else if (type === 'OptionButton') {
      const v = state.get(tg.id)!.Value;
      const was = v === true || (typeof v === 'number' && v !== 0);
      for (const d of defs.values()) {
        if (d.type === 'OptionButton' && d.id !== tg.id && d.parentId === tg.def!.parentId) { apply(d.id, { Value: false }); send({ t: 'state', id: d.id, props: { Value: false } }); }
      }
      if (was) apply(tg.id, { Value: true }); else emit(tg.id, 'Click', [], { Value: true });
    } else if (type === 'SSCheck') {   // Click(Value As Integer): the new Value, True = -1
      const now = state.get(tg.id)!.Value !== true;
      emit(tg.id, 'Click', [now ? -1 : 0], { Value: now });
    } else if (type === 'SSOption') {
      const was = state.get(tg.id)!.Value === true;
      for (const d of defs.values()) {
        if (d.type === 'SSOption' && d.id !== tg.id && d.parentId === tg.def!.parentId && state.get(d.id)!.Value === true) {
          apply(d.id, { Value: false }); send({ t: 'state', id: d.id, props: { Value: false } });
        }
      }
      if (was) apply(tg.id, { Value: true }); else emit(tg.id, 'Click', [-1], { Value: true });
    } else if (type === 'SSRibbon') {   // a toggle; ribbons of one container with the same GroupNumber (above 0) release each other
      const me = state.get(tg.id)!, group = Number(me.GroupNumber) || 0;
      const down = group > 0 ? [...defs.values()].filter(d => d.type === 'SSRibbon' && d.id !== tg.id && d.parentId === tg.def!.parentId
        && (Number(state.get(d.id)!.GroupNumber) || 0) === group && state.get(d.id)!.Value === true).map(d => d.id) : [];
      const r = ribbonClick({ value: me.Value === true, group, allowAllUp: me.GroupAllowAllUp !== false }, down);
      for (const id of r.release) { apply(id, { Value: false }); send({ t: 'state', id, props: { Value: false } }); }
      if (r.value === (me.Value === true)) return;   // a ribbon that stays down (GroupAllowAllUp = False): nothing changed, no Click
      emit(tg.id, 'Click', [r.value ? -1 : 0], { Value: r.value });
    }
  }
  on<MouseEvent>('dblclick', e => { const tg = clickTarget(e); if (!blocked && tg && usable(tg.id)) emit(tg.id, 'DblClick'); });

  // --- mouse ---
  // VB6 mouse capture: the control that got MouseDown gets MouseMove and MouseUp until the button is released, also outside its
  // area (X / Y relative to it, maybe negative). The document's listeners see the pointer anywhere while a button is down.
  let captured: string | null = null;
  /** Where the mouse was last seen (viewport px): PopupMenu without X and Y shows the menu there. */
  let lastMouse: { x: number; y: number } | null = null;
  /** A point in twips from the origin of a control (a PictureBox: from the inside of its border, its drawing's 0, 0) or the client area. */
  function posIn(id: string, x: number, y: number): [number, number] | null {
    const v = id === 'form' ? surface.clientEl : (defs.get(id)?.type === 'PictureBox' ? viewOf(id)?.childHost : undefined) ?? viewOf(id)?.el;
    if (!v) return null;
    const box = v.getBoundingClientRect();
    return [Math.round((x - box.left) * 15), Math.round((y - box.top) * 15)];
  }
  function mouseTo(id: string, event: string, e: MouseEvent): void {
    if (isGameType(defs.get(id)?.type)) return;   // its own mouse events, in the game's pixels (gameView.ts / gameControl.ts)
    const p = posIn(id, e.clientX, e.clientY);
    if (!p) return;
    const button = event === 'MouseMove' ? e.buttons & 7 : e.button === 0 ? 1 : e.button === 2 ? 2 : e.button === 1 ? 4 : 0;
    emit(id, event, [button, shiftBits(e), p[0], p[1]]);
  }
  // drag and drop (dragDrop.ts): it takes the mouse while a drag is on
  const dnd = installDragDrop({
    doc: root.ownerDocument, layer: surface.el, client: surface.clientEl, blocked: () => blocked,
    // an MDI form's empty workspace is the MDI form (its children handle their own drags)
    idAt: t => targetOf(t)?.id ?? (inChild(t) && !mdi!.childRoot(t) ? 'form' : null), defOf: id => defs.get(id), propsOf, usable, elOf: id => viewOf(id)?.el,
    fieldOf: id => { const el = viewOf(id)?.inputEl ?? null; return isTextField(el) ? el : null; },
    pos: posIn, emit: (id, event, args) => emit(id, event, args), send, asset: r => resolveAsset(r.asset),
  });
  root.addEventListener('vbfiledrag', e => { if (!disposed) fileDrag((e as CustomEvent<FileDrag>).detail); }, { signal: ac.signal });
  /** Files dragged from Finder. An MDI form passes them on to the child window under the pointer (its mount takes them as its own),
   *  and keeps track of it: a child the drag leaves gets `leave`, the one it reaches `enter`. Outside the children: the MDI form. */
  let fileChild: HTMLElement | null = null;
  let filePaths: string[] = [];
  function fileDrag(f: FileDrag): void {
    if (!mdi) { dnd.fileDrag(f); return; }
    const to = (child: HTMLElement | null, d: FileDrag): void => {
      if (child) child.dispatchEvent(new CustomEvent('vbfiledrag', { detail: d })); else dnd.fileDrag(d);
    };
    const doc = root.ownerDocument;
    const under = (): HTMLElement | null => mdi!.childRoot(f.x !== undefined && f.y !== undefined && typeof doc.elementFromPoint === 'function'
      ? doc.elementFromPoint(f.x, f.y) : null);
    if (f.type === 'enter') { filePaths = [...f.paths ?? []]; fileChild = under(); to(fileChild, f); return; }
    if (f.type === 'over' || f.type === 'drop') {
      const c = under();
      if (c !== fileChild) {
        to(fileChild, { type: 'leave', x: f.x, y: f.y });
        to(fileChild = c, { type: 'enter', paths: f.paths ?? filePaths, x: f.x, y: f.y });
      }
    }
    const c = fileChild;
    if (f.type === 'drop' || f.type === 'leave') fileChild = null;
    to(c, f);
  }
  on<MouseEvent>('mousedown', e => {
    lastMouse = { x: e.clientX, y: e.clientY };
    const tg = targetOf(e.target);
    if (blocked || !tg || !usable(tg.id)) return;   // a disabled control gets no mouse events
    if (dnd.mouseDown(e, tg.id)) return;            // DragMode = 1: the drag has the mouse, no MouseDown
    const ie = tg.def && CLICK_FOCUS.has(tg.def.type) && e.button === 0 ? viewOf(tg.id)?.inputEl : undefined;
    if (ie && ie.tabIndex >= 0 && ie.ownerDocument.activeElement !== ie) { e.preventDefault(); ie.focus(); }
    captured = tg.id;
    mouseTo(tg.id, 'MouseDown', e);
  });
  for (const [type, event] of [['mousemove', 'MouseMove'], ['mouseup', 'MouseUp']] as const) {
    root.ownerDocument.addEventListener(type, (e: MouseEvent) => {
      if (surface.el.contains(e.target as Node)) lastMouse = { x: e.clientX, y: e.clientY };
      const id = captured;
      if (type === 'mouseup') captured = null;
      if (blocked) { captured = null; return; }
      if (type === 'mousemove' ? dnd.mouseMove(e) : dnd.mouseUp(e)) { captured = null; return; }   // the drag's, not MouseMove / MouseUp
      if (id !== null) { if (usable(id) && (id === 'form' || defs.has(id))) mouseTo(id, event, e); return; }
      const tg = targetOf(e.target);
      if (tg && usable(tg.id)) mouseTo(tg.id, event, e);
    }, { signal: ac.signal });
  }

  // --- focus ---
  // the focus came from outside the form (another form, or the window became the key window): the form is the active one
  on<FocusEvent>('focusin', e => {
    if (!blocked && !inChild(e.target) && !(e.relatedTarget instanceof Node && surface.el.contains(e.relatedTarget))) send({ t: 'activated' });
  });
  const view = root.ownerDocument.defaultView;
  if (root.dataset.vbWindow !== undefined && view) view.addEventListener('focus', () => { if (!blocked && !disposed) send({ t: 'activated' }); }, { signal: ac.signal });
  // Validate: when the focus leaves a control that has Validate code for a control whose CausesValidation is True, the event goes to the
  // program first; LostFocus, GotFocus and the click on the new control wait for its answer (`held`). Cancel puts the focus back, silently.
  let validation: { requestId: number; from: string; held: (() => void)[] } | null = null;
  let silent = false;
  const later = (f: () => void): void => { if (validation) validation.held.push(f); else f(); };
  on<FocusEvent>('focusin', e => {
    const tg = targetOf(e.target);
    if (silent || blocked || !tg?.def || targetOf(e.relatedTarget)?.id === tg.id) return;
    later(() => {
      if (handles(tg.id, 'GotFocus')) emit(tg.id, 'GotFocus');
      else send({ t: 'focused', id: tg.id });   // the run session keeps ActiveControl
    });
  });
  on<FocusEvent>('focusout', e => {
    const tg = targetOf(e.target), to = targetOf(e.relatedTarget);
    if (silent || blocked || !tg?.def || to?.id === tg.id) return;
    if (!validation && to?.def && handles(tg.id, 'Validate') && propsOf(to.id).CausesValidation !== false && usable(to.id)) {
      validation = { requestId: ++reqSeq, from: tg.id, held: [] };
      send({ t: 'event', id: tg.id, event: 'Validate', args: [0], requestId: validation.requestId });
    }
    later(() => emit(tg.id, 'LostFocus'));
  });

  // --- text, lists, scroll bars ---
  on<Event>('input', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
    const type = tg.def.type, el = e.target as HTMLElement;
    if (type === 'TextBox') {   // a multi-line box gives CR LF line breaks (the textarea holds LF); the caret moved with the text
      const text = vbText((el as HTMLInputElement).value, el instanceof HTMLTextAreaElement);
      selDirty.delete(tg.id);
      emit(tg.id, 'Change', [], { Text: text, ...selOf(tg.id, text) });
    } else if (type === 'ComboBox' && !(el as HTMLInputElement).readOnly) {   // typed text is no item of the list: ListIndex -1
      const pick = el.dataset.vbPick;
      emit(tg.id, 'Change', [], { Text: (el as HTMLInputElement).value, ListIndex: pick === undefined ? -1 : Number(pick) });
    } else if (type === 'MaskedEdit' || ((type === 'DataCombo' || type === 'ImageCombo') && !(el as HTMLInputElement).readOnly)) {
      emit(tg.id, 'Change', [], { Text: (el as HTMLInputElement).value });
    } else if (type === 'RichTextBox') {
      emit(tg.id, 'Change', [], { Text: el.textContent ?? '', Runs: encodeRuns(readRuns(el)) });
    } else if (type === 'HScrollBar' || type === 'VScrollBar' || type === 'Slider' || type === 'FlatScrollBar') emit(tg.id, 'Scroll', [], { Value: Number(el.dataset.value) || 0 });
  });
  on<Event>('change', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
    const type = tg.def.type, el = e.target as HTMLElement;
    if (type === 'ListBox' && (el as HTMLSelectElement).multiple) {
      // MultiSelect: every item's flag; ListIndex is the item the user changed (the focus), as in VB6
      const opts = [...(el as HTMLSelectElement).options], was = String(propsOf(tg.id).SelFlags ?? '');
      const flags = opts.map(o => (o.selected ? '1' : '0')).join('');
      const changed = opts.findIndex((o, i) => o.selected !== (was[i] === '1'));
      const li = changed >= 0 ? changed : Number(propsOf(tg.id).ListIndex ?? -1);
      emit(tg.id, 'Click', [], { ListIndex: li, SelFlags: flags });
    } else if (type === 'ListBox' || type === 'FileListBox' || type === 'DataList') emit(tg.id, 'Click', [], { ListIndex: (el as HTMLSelectElement).selectedIndex });
    else if (type === 'HScrollBar' || type === 'VScrollBar' || type === 'Slider' || type === 'UpDown' || type === 'FlatScrollBar') emit(tg.id, 'Change', [], { Value: Number(el.dataset.value) || 0 });
    else if (type === 'DTPicker') emit(tg.id, 'Change', [], { Value: el.dataset.value ? Number(el.dataset.value) : null });
  });
  // UpDown arrows: UpClick / DownClick (then Change, from the `change` event above)
  for (const [dom, event] of [['vbupclick', 'UpClick'], ['vbdownclick', 'DownClick']] as const) {
    on<Event>(dom, e => {
      const tg = targetOf(e.target);
      if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
      emit(tg.id, event, [], { Value: Number((e.target as HTMLElement).dataset.value) || 0 });
    });
  }
  // StatusBar panel click (PanelClick gets the panel's 1-based index; the run session turns it into the Panel object)
  on<CustomEvent>('vbpanelclick', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl || !usable(tg.id)) return;
    emit(tg.id, 'PanelClick', [Number(e.detail.index)]);
  });
  // Toolbar: a click on a button toggles a check button or presses a group button (the new lines carry the state), then ButtonClick(Button)
  on<CustomEvent>('vbbuttonclick', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl || !usable(tg.id)) return;
    const index = Number(e.detail.index), cur = propsOf(tg.id).Buttons;
    const lines = userClickButton(Array.isArray(cur) ? cur.map(String) : [], index);
    if (lines) emit(tg.id, 'ButtonClick', [index], { Buttons: lines });
  });
  // TabStrip: a click on a tab selects it, then Click
  on<CustomEvent>('vbtabclick', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl || !usable(tg.id)) return;
    emit(tg.id, 'Click', [], { SelectedTab: Number(e.detail.index) });
  });
  // SSTab: a click on another tab shows it, then Click(PreviousTab)
  on<CustomEvent>('vbsstabclick', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl || !usable(tg.id)) return;
    emit(tg.id, 'Click', [Number(e.detail.previous)], { Tab: Number(e.detail.index) });
  });
  // TreeView / ListView / MSFlexGrid: the renderer reports clicks by 1-based collection index (the run session maps them to objects)
  const custom = (type: string, fn: (id: string, d: Record<string, number | boolean | string>) => void) => on<CustomEvent>(type, e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl || !usable(tg.id)) return;
    fn(tg.id, e.detail);
  });
  custom('vbnodeclick', (id, d) => emit(id, 'NodeClick', [Number(d.index)], { SelectedNode: Number(d.index) }));
  custom('vbnodetoggle', (id, d) => emit(id, d.expanded ? 'Expand' : 'Collapse', [Number(d.index)], { Toggled: `${d.index}|${d.expanded ? 1 : 0}` }));
  custom('vbitemclick', (id, d) => emit(id, 'ItemClick', [Number(d.index)], { SelectedIndex: Number(d.index) }));
  // DriveListBox / DirListBox: the drive picked, a folder clicked (its ListIndex) or opened by a double click (the new Path)
  custom('vbdrive', (id, d) => emit(id, 'Change', [], { Drive: String(d.drive) }));
  custom('vbdropdown', id => emit(id, 'DropDown'));
  // ImageCombo: an item was picked (its 1-based index; Text follows from the field), the list opened. CoolBar: bands were dragged (the new lines).
  custom('vbcomboitem', (id, d) => emit(id, 'Click', [], { SelectedIndex: Number(d.index), Text: (viewOf(id)!.inputEl as HTMLInputElement).value }));
  custom('vbcombodrop', id => emit(id, 'Dropdown'));
  on<CustomEvent>('vbbandresize', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
    emit(tg.id, 'BandResize', [], { Bands: (e.detail as { lines: string[] }).lines });
  });
  // DTPicker closed its calendar; MonthView: a selection by the user (then DateClick on the mouse release) and a double click on a day
  custom('vbcloseup', id => emit(id, 'CloseUp'));
  custom('vbmvselect', (id, d) => {
    const cur = propsOf(id);
    if (cur.SelStart === d.start && cur.SelEnd === d.end) return;
    emit(id, 'SelChange', [Number(d.start), Number(d.end)], { SelStart: Number(d.start), SelEnd: Number(d.end), Value: Number(d.start) });
  });
  custom('vbdateclick', (id, d) => emit(id, 'DateClick', [Number(d.serial)]));
  custom('vbdatedblclick', (id, d) => emit(id, 'DateDblClick', [Number(d.serial)]));
  // MaskedEdit: a character the mask refuses, and a full mask with AutoTab (the focus moves on)
  custom('vbvalidationerror', (id, d) => emit(id, 'ValidationError', [String(d.text), Number(d.pos)]));
  custom('vbautotab', id => focusNext(id));
  // MSChart: a click on a bar, point or slice (1-based series = column, data point = row; MouseFlags 0; Cancel is not used)
  custom('vbpointselect', (id, d) => emit(id, 'PointSelected', [Number(d.series), Number(d.point), Number(d.flags), 0]));
  // Media, Agent, and GameView actions are interpreted by the run session. GameView can release held input even after it is blocked.
  on<CustomEvent>('vbuseraction', e => {
    const tg = targetOf(e.target);
    if (!tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
    const release = isGameType(tg.def.type) && e.detail?.verb === 'blur';
    if (!release && (blocked || !usable(tg.id))) return;
    send({ t: 'state', id: tg.id, props: { UserAction: JSON.stringify(e.detail) } });
  });
  // MMControl / MediaPlayer: the media element ended or knows its length (reported even while the form is blocked or disabled: a
  // Play with Wait or Notify waits for it)
  on<CustomEvent>('vbmediastate', e => {
    const tg = targetOf(e.target);
    if (tg?.def && e.target === viewOf(tg.id)?.inputEl) send({ t: 'state', id: tg.id, props: { UserAction: JSON.stringify(e.detail) } });
  });
  custom('vbdirclick', (id, d) => emit(id, 'Click', [], { ListIndex: Number(d.index) }));
  custom('vbdiropen', (id, d) => emit(id, 'Change', [], { Path: String(d.path), List: [], ListIndex: -1 }));
  // WebBrowser: the page of a Navigate has loaded (reported even while the form is blocked: the run session raises the events)
  on<CustomEvent>('vbwebload', e => {
    const tg = targetOf(e.target);
    if (tg?.def?.type === 'WebBrowser') send({ t: 'state', id: tg.id, props: { Loaded: Number(e.detail.seq), LoadedTitle: String(e.detail.title ?? '') } });
  });
  custom('vbcolclick', (id, d) => emit(id, 'ColumnClick', [Number(d.index)]));
  custom('vbcellclick', (id, d) => {
    const cur = propsOf(id);
    if (cur.Row === d.row && cur.Col === d.col) return;
    emit(id, 'RowColChange', [], { Row: Number(d.row), Col: Number(d.col) });
    emit(id, 'SelChange');
  });
  // RichTextBox: the selection (and the format of it) changed; SelChange only when something differs from what the program knows
  on<CustomEvent>('vbselchange', e => {
    const tg = targetOf(e.target);
    if (blocked || !tg?.def || e.target !== viewOf(tg.id)?.inputEl) return;
    const st = e.detail as Props, cur = propsOf(tg.id);
    if (Object.keys(st).every(k => cur[k] === st[k])) return;
    emit(tg.id, 'SelChange', [], st);
  });
  on<CustomEvent>('vbselect', e => {
    const tg = targetOf(e.target);
    const ie = tg && viewOf(tg.id)?.inputEl as HTMLInputElement | undefined;
    if (blocked || !tg || !ie) return;
    emit(tg.id, 'Click', [], { ListIndex: e.detail.index, Text: ie.value });
  });

  // --- keyboard ---
  /** The next control in tab order that can take the focus (MaskedEdit AutoTab). */
  function focusNext(id: string): void {
    const order = [...tabOrder()].sort((a, b) => a[1] - b[1]).map(([i]) => i);
    const at = order.indexOf(id);
    for (let k = 1; k < order.length; k++) {
      const n = order[(at + k) % order.length];
      if (usable(n) && (viewOf(n)?.inputEl?.tabIndex ?? -1) >= 0) { viewOf(n)!.inputEl!.focus(); return; }
    }
  }
  /** The control shown and enabled, and so are the containers around it. */
  function reachable(id: string): boolean {
    for (let d = defs.get(id), n = 0; d && n < 50; n++) {
      if (!usable(d.id)) return false;
      const parent = d.parentId === null ? undefined : defs.get(d.parentId);
      if (parent?.type === 'SSTab' && (d.tab ?? 0) !== Number(propsOf(parent.id).Tab ?? 0)) return false;
      d = parent;
    }
    return true;
  }
  /** Alt+letter: the letter of a Caption's & (the letter the key types; its code's when Option typed another character). The control is pressed
   *  or, for a Label or Frame, the focus goes to the next control in tab order; with several matches the next one after the focused one. */
  function accelerate(e: KeyboardEvent): boolean {
    const letter = keyLetter(e);
    if (!letter) return false;
    const hits = [...tabOrder()].sort((a, b) => a[1] - b[1]).map(([id]) => id).filter(id => {
      const t = defs.get(id)?.type;
      if (!t || !(ACCEL_CLICK.has(t) || ACCEL_FOCUS.has(t)) || !reachable(id)) return false;
      const { text, index } = parseMnemonic(String(propsOf(id).Caption ?? ''));
      return index >= 0 && text[index].toLowerCase() === letter;
    });
    if (!hits.length) return false;
    const here = targetOf(root.ownerDocument.activeElement)?.id ?? '';
    const id = hits[(hits.indexOf(here) + 1) % hits.length];
    const v = viewOf(id);
    if (ACCEL_FOCUS.has(defs.get(id)!.type)) focusNext(id);
    else { v?.inputEl?.focus(); (v?.inputEl ?? v?.el)?.click(); }
    return true;
  }
  /** A MaskedEdit with a Mask puts typed characters in itself (see calendar.ts). */
  const isMasked = (el: EventTarget | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.dataset.mask === '1';
  function insertKey(el: EventTarget | null, ascii: number): void {
    if (!typable(ascii)) return;
    if (isMasked(el)) { if (!el.readOnly) el.dispatchEvent(new CustomEvent('vbmaskkey', { detail: { ascii } })); return; }
    if (!isTextField(el) || el.readOnly) return;
    const start = el.selectionStart ?? el.value.length, end = el.selectionEnd ?? start;
    let text = String.fromCharCode(ascii), from = start;
    if (ascii === 8) {
      if (start === end) { if (start === 0) return; from = start - 1; }
      text = '';
    } else if (ascii === 13) {
      if (!(el instanceof HTMLTextAreaElement)) return;
      text = '\n';
    } else if (el.maxLength > 0 && el.value.length - (end - start) >= el.maxLength) return;
    el.setRangeText(text, from, end, 'end');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function sendKeyPress(chain: string[], ascii: number, el: EventTarget | null): void {
    const [id, ...rest] = chain;
    const requestId = ++reqSeq;
    pending.set(requestId, { rest, el });
    send({ t: 'event', id, event: 'KeyPress', args: [ascii], requestId });
  }
  function clickButton(prop: 'Default' | 'Cancel'): void {
    for (const d of defs.values()) {
      if (d.type !== 'CommandButton' || propsOf(d.id)[prop] !== true || !reachable(d.id)) continue;
      const button = viewOf(d.id)?.inputEl;
      if (button) { button.click(); return; }
    }
  }
  const chainOf = (id: string): string[] => (id !== 'form' && formState.KeyPreview === true ? ['form', id] : [id]);

  on<KeyboardEvent>('keydown', e => {
    keepAltFromSystem(e);
    if (inChild(e.target)) return;   // an MDI child's own
    const tg = targetOf(e.target) ?? { id: 'form', def: null };
    if (blocked) { e.preventDefault(); return; }
    // VB6: the menu bar's own keys first (Alt, F10, Alt+letter of a menu, a menu's Shortcut; an MDI child's: the MDI form's bar, see
    // mdiWorkspace.ts), then the Alt+letter of a control's Caption
    if (!opts.mdiChild && surface.menuBar.keyDown(e)) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && accelerate(e)) { e.preventDefault(); return; }   // Option+O (Mac) would type a special character
    const prevented = e.defaultPrevented;   // e.g. an open combo list closing on Escape
    const chain = chainOf(tg.id);
    const code = vbKeyCode(e), shift = shiftBits(e);
    for (const id of chain) emit(id, 'KeyDown', [code, shift]);
    const ascii = keyAscii(e);
    const pc = ascii === null ? [] : chain.filter(id => handles(id, 'KeyPress'));
    // a control character (Esc, Ctrl+C ...) is reported, but the field keeps its own action for it (copy, paste ...)
    if (pc.length) { if (isTextField(e.target) && typable(ascii!)) e.preventDefault(); sendKeyPress(pc, ascii!, e.target); }
    else if (ascii !== null && typable(ascii) && isMasked(e.target)) { e.preventDefault(); insertKey(e.target, ascii); }
    if (e.key === 'Enter' && !prevented && tg.def?.type !== 'CommandButton' && tg.def?.type !== 'RichTextBox' && !(e.target instanceof HTMLTextAreaElement)) clickButton('Default');
    else if (e.key === 'Escape' && !prevented) clickButton('Cancel');
  });
  on<KeyboardEvent>('keyup', e => {
    keepAltFromSystem(e);
    if (inChild(e.target)) return;
    const tg = targetOf(e.target) ?? { id: 'form', def: null };
    if (blocked) return;
    if (!opts.mdiChild && surface.menuBar.keyUp(e)) return;
    for (const id of chainOf(tg.id)) emit(id, 'KeyUp', [vbKeyCode(e), shiftBits(e)]);
  });

  // --- Screen.MousePointer: over this form and everything in it, whatever the controls ask for ---
  let screenStyle: HTMLStyleElement | null = null;
  function setScreenCursor(css: string): void {
    surface.el.toggleAttribute('data-vb-screen', css !== '');
    if (!css) { screenStyle?.remove(); screenStyle = null; return; }
    if (!screenStyle) { screenStyle = root.ownerDocument.createElement('style'); root.ownerDocument.head.appendChild(screenStyle); }
    screenStyle.textContent = `[data-vb-screen], [data-vb-screen] * { cursor: ${css} !important; }`;
  }
  if (s.cursor) setScreenCursor(s.cursor);

  // --- blocked overlay ---
  const gameInputBlocked = (): boolean => blocked || surface.el.style.display === 'none';
  function syncGameInput(): void {
    const GameInputBlocked = gameInputBlocked();
    for (const [id, def] of defs) if (isGameType(def.type)) viewOf(id)?.update({ GameInputBlocked });
  }

  function setBlocked(b: boolean): void {
    blocked = b;
    syncGameInput();
    if (b) surface.menuBar.close();
    if (b && !overlay) {
      overlay = document.createElement('div');
      overlay.className = 'vb-blocked';
      overlay.style.cssText = 'position:absolute;left:0;top:0;right:0;bottom:0;z-index:2147483647;background:transparent;cursor:default';
      surface.el.appendChild(overlay);
    } else if (!b && overlay) { overlay.remove(); overlay = null; }
  }

  // --- window size ---
  let observer: ResizeObserver | null = null;
  if (root.dataset.vbWindow !== undefined && typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(entries => {
      const r = entries[entries.length - 1]?.contentRect;
      if (!r || disposed) return;
      const width = Math.round(r.width * 15), height = Math.round(r.height * 15);
      // same pixel size as the form state: no change (also the echo of a size set by code, which need not be whole pixels)
      const px = (v: PropValue | undefined) => Math.round(Number(v) / 15);
      if (Math.round(r.width) === px(formState.Width) && Math.round(r.height) === px(formState.Height)) return;
      apply('form', { Width: width, Height: height });
      send({ t: 'resized', width, height });
    });
    observer.observe(root);
  }

  /** VB6: a shown form focuses the first control in tab order; without one the form itself gets the keys. */
  function focusInitial(): void {
    const first = [...tabOrder()].sort((a, b) => a[1] - b[1]).map(([id]) => id)
      .find(id => usable(id) && (viewOf(id)?.inputEl?.tabIndex ?? -1) >= 0);
    (first ? viewOf(first)!.inputEl! : surface.el).focus();
  }
  // --- MDI form: the workspace with the children ---
  const ownMenus = (): ControlDef[] => [...defs.values()].filter(isMenu).map(d => ({ ...d, props: { ...state.get(d.id) } }));
  if (s.form.mdi && !opts.mdiChild) {
    mdi = createMdiWorkspace({
      surface, ownMenus, ownMenuHost: menu, formProps: () => formState,
      mount: (r, cs, p) => mountFormWindow(r, cs, p, { mdiChild: true }),
      post: (key, m) => send({ t: 'mdiFrom', key, m }),
      setBar: (list, host) => {
        if (!list && !barHost) return;
        barHost = host;
        surface.menuBar.set(list ?? ownMenus());
      },
      setCaptionSuffix: suffix => {
        if (suffix === captionSuffix) return;
        captionSuffix = suffix;
        surface.update('form', { Caption: String(formState.Caption ?? '') + (suffix ?? '') });
      },
    });
  }
  function inChild(t: EventTarget | null): boolean { return !!mdi && t instanceof Node && mdi.el.contains(t); }

  // the session sends focusInitial once Form_Activate has run (VB6: Load, Resize, Activate, then the first control's GotFocus)
  queueMicrotask(() => { if (!disposed) send({ t: 'ready' }); });

  return {
    surface, menuHost: menu,
    resize(width, height, report) {
      apply('form', { Width: width, Height: height });
      if (report) send({ t: 'resized', width, height });
    },
    receive(m) {
      if (mdi?.receive(m)) return;
      switch (m.t) {
        case 'patch': if (m.id === 'form' || defs.has(m.id)) apply(m.id, m.props); break;
        case 'patches': for (const p of m.items) if (p.id === 'form' || defs.has(p.id)) apply(p.id, p.props); break;
        case 'focus': viewOf(m.id)?.inputEl?.focus(); break;
        case 'addControl':
          if (defs.has(m.def.id)) break;
          defs.set(m.def.id, m.def);
          state.set(m.def.id, { ...m.def.props });
          s.handled[m.def.id] = m.handled;
          surface.addControl(m.def);
          if (isGameType(m.def.type) && gameInputBlocked()) viewOf(m.def.id)?.update({ GameInputBlocked: true });
          tabsChanged();
          break;
        case 'handled': s.handled = m.handled; break;
        case 'removeControl':
          if (!defs.has(m.id)) break;
          layers.get(m.id)?.dispose();
          layers.delete(m.id);
          surface.removeControl(m.id);
          defs.delete(m.id);
          state.delete(m.id);
          tabsChanged();
          break;
        case 'show': surface.el.style.display = ''; syncGameInput(); break;
        case 'focusInitial':   // unless code (SetFocus in Form_Activate) has already put the focus in the form
          if (!surface.el.contains(root.ownerDocument.activeElement)) focusInitial();
          break;
        case 'hide': surface.el.style.display = 'none'; syncGameInput(); break;
        case 'blocked': setBlocked(m.blocked); break;
        case 'validated': {
          const v = validation;
          if (!v || v.requestId !== m.requestId) break;
          validation = null;
          if (m.cancel) {   // the focus stays where it was: no LostFocus, GotFocus or click
            silent = true;
            try { viewOf(v.from)?.inputEl?.focus(); } finally { silent = false; }
          } else for (const f of v.held) f();
          break;
        }
        case 'cursor': setScreenCursor(m.css); break;
        case 'drag': case 'oleDrag': case 'oleEffect': dnd.receive(m); break;
        case 'eventDone': { const w = menuWaits.get(m.requestId); menuWaits.delete(m.requestId); w?.(); break; }
        case 'popup': {
          // X and Y are client twips; without them the menu shows at the mouse (or the client area's corner)
          const c = surface.clientEl.getBoundingClientRect();
          const x = m.x !== null ? c.left + m.x / 15 : lastMouse?.x ?? c.left, y = m.y !== null ? c.top + m.y / 15 : lastMouse?.y ?? c.top;
          const requestId = m.requestId;
          void surface.menuBar.popup(m.id, x, y, { flags: m.flags, bold: m.bold }).then(id => { if (!disposed) send({ t: 'popupDone', requestId, id }); });
          break;
        }
        case 'keyResult': {
          const p = pending.get(m.requestId);
          pending.delete(m.requestId);
          if (!p || m.keyAscii === 0) break;
          if (p.rest.length) sendKeyPress(p.rest, m.keyAscii, p.el); else insertKey(p.el, m.keyAscii);
          break;
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (selTimer) clearTimeout(selTimer);
      ac.abort();
      dnd.dispose();
      observer?.disconnect();
      mdi?.dispose();
      // an open combo list holds a document listener until it is closed. The form leaves the page first: an IDE dialog
      // listens for Escape on the document (capture), and would take this one as Cancel (the AI Wizard's progress dialog did).
      surface.el.remove();
      for (const v of surface.views.values()) v.inputEl?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      for (const l of layers.values()) l.dispose();
      screenStyle?.remove();
      surface.dispose();   // media Blob URLs
      surface.el.remove();
    },
  };
}
