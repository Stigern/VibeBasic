// Ask AI's game probe: before a request about a GameView or Game3DView game goes to the model, VibeBasic runs a copy of the game in a hidden box
// (tryRun.ts), lets it run a moment, reads the camera and the sprites, and plays the mouse the way a user would (a click on a sprite
// in view, a drag across a few, a right click) through the same path as a real click. For each action the report says what the
// mouse events got and which of the form's variables changed, any Debug.Print lines and any run-time error. The model then reasons
// from what happened instead of from what the code seems to say. Seen live: an RTS where every Ask AI round added the camera to the
// click once more, while a single probe shows "MouseDown got X = 480, Y = 1600 on the unit at 480, 1600; gMsg became No unit there".
// A 3D game is clicked in the middle of the screen (the crosshair of a shooter), and the report names the object ObjectAt finds there;
// its mouse positions are screen px.
import type { Backend } from '../backend/backend';
import { gameScreen } from '../model/game';
import { twipsToPx } from '../model/twips';
import type { ControlDef, FormDef, Project } from '../model/types';
import { openTry, settle, type TryRun } from './tryRun';

/** How long the game runs before the first action, and after each one (ms). */
export const PROBE_WARMUP_MS = 600;
export const PROBE_STEP_MS = 250;
/** The most sprites listed, and variable changes per action. */
const MAX_SPRITES = 12;
const MAX_CHANGES = 12;
/** The report is cut to this many characters. */
export const MAX_PROBE_CHARS = 4000;

/** Words in a request about the mouse (English and Norwegian): the probe plays the mouse then. */
const MOUSE_WORDS = /\b(?:click\w*|select\w*|pick\w*|mouse|drag\w*|marquee|rubber.?band|box.?select\w*|right.?click\w*|order\w*|command\w*|klikk\w*|velg\w*|valg\w*|mus(?:a|en)?|marker\w*|dra|drar|høyreklikk\w*)\b/iu;
const DRAG_WORDS = /\b(?:drag\w*|marquee|rubber.?band|box|rectangle|area|several|multiple|dra|drar|flere|rute|firkant|område)\b/iu;
const RIGHT_WORDS = /\b(?:right.?click\w*|move\w*|order\w*|attack\w*|command\w*|go\s+to|høyreklikk\w*|flytt\w*|angrip\w*|ordre)\b/iu;

/** A game control: a GameView or a Game3DView. */
const isGame = (c: ControlDef): boolean => c.type === 'GameView' || c.type === 'Game3DView';

/** Whether a request about `form` gets a probe: the form has a game control and the request is about the mouse (or asked again). */
export function wantsProbe(form: FormDef | null | undefined, request: string, askedBefore = false): boolean {
  return !!form?.controls.some(isGame) && (askedBefore || MOUSE_WORDS.test(request));
}

/** A sprite (2D: X, Y) or a 3D object (X, Y, Z) of a probe. */
export interface ProbeSprite { name: string; tag: string; x: number; y: number; z?: number; visible: boolean; fixed: boolean }
export interface ProbeAction { what: string; got: string; changed: string[]; printed: string[]; error?: string }
export interface ProbeResult { game: string; camera: string; sprites: ProbeSprite[]; spriteCount: number; actions: ProbeAction[]; startError?: string; printed: string[];
  /** A Game3DView: `sprites` are its objects. */ is3d?: boolean }

const num = (s: string): number => { const n = parseFloat(s.trim()); return Number.isFinite(n) ? n : 0; };
const MARK = '\u0001';

/** What a request should tell the model about `r`. */
export function probeText(r: ProbeResult): string {
  const lines = [`What happened when VibeBasic ran a copy of the game for a moment and used the mouse itself (${r.game}):`];
  if (r.startError) lines.push(`It stopped with ${r.startError} before any input.`);
  lines.push(r.camera);
  if (r.is3d) {
    lines.push(r.sprites.length ? `Objects (${r.sprites.length} of ${r.spriteCount}; name, tag: X, Y, Z):` : 'The game has no objects.',
      ...r.sprites.map(s => `  ${s.name || '(no name)'}${s.tag ? `, ${s.tag}` : ''}: ${s.x}, ${s.y}, ${s.z ?? 0}${s.visible ? '' : ' (not Visible)'}`));
  } else if (r.sprites.length) {
    lines.push(`Sprites in view (${r.sprites.length} of ${r.spriteCount}; name, tag: world X, Y):`,
      ...r.sprites.map(s => `  ${s.name || '(no name)'}${s.tag ? `, ${s.tag}` : ''}: ${s.x}, ${s.y}${s.fixed ? ' (Fixed: screen position)' : ''}`));
  } else lines.push(r.spriteCount ? `None of the ${r.spriteCount} sprites is in view.` : 'The game has no sprites (it draws everything itself).');
  if (r.printed.length) lines.push(`Debug.Print while it ran: ${r.printed.slice(-5).join(' | ')}`);
  for (const a of r.actions) {
    lines.push(`${a.what}:`, `  ${a.got}`);
    lines.push(a.changed.length ? `  Variables that changed: ${a.changed.join('; ')}` : '  No module-level variable of the form changed (other than those that change every Tick).');
    if (a.printed.length) lines.push(`  Debug.Print: ${a.printed.slice(0, 5).join(' | ')}`);
    if (a.error) lines.push(`  It stopped with ${a.error}.`);
  }
  lines.push('This is what the code does now; use it to find the cause before you change anything.');
  const text = lines.join('\n');
  return text.length > MAX_PROBE_CHARS ? `${text.slice(0, MAX_PROBE_CHARS - 4)}\n...` : text;
}

/** What the actions did, to compare a probe after a fix with the one before (same actions, same result: nothing changed). */
export const probeOutcome = (r: ProbeResult): string =>
  r.actions.map(a => `${a.what}|${a.changed.filter(c => !/^\w*(?:tick|time|pulse|frame)\w*\b/i.test(c)).join(';')}|${a.error ?? ''}`).join('\n');

/**
 * Runs a copy of `project` and probes the GameView of form `formName` (the startup form when absent). Null when there is no
 * GameView or the run could not start. `request` chooses the actions: a left click always, a drag and a right click when the
 * request is about them.
 */
export async function probeGame(project: Project, base: Backend, doc: Document, request: string,
  o: { formName?: string; signal?: AbortSignal; warmupMs?: number; stepMs?: number;
    /** Told each action as it starts (the waiting dialog shows it). */ onStep?: (what: string) => void } = {}): Promise<ProbeResult | null> {
  if (o.signal?.aborted) return null;
  const p: Project = structuredClone(project);
  // the form under test starts the copy
  const form = p.forms.find(f => f.name.toLowerCase() === (o.formName ?? p.startupForm).toLowerCase()) ?? p.forms[0];
  const gameDef = form?.controls.find(isGame);
  if (!form || !gameDef) return null;
  if (gameDef.type === 'Game3DView') return probe3d(p, form, gameDef, base, doc, request, o);
  p.startupForm = form.name;
  const printed: string[] = [];
  let collecting: string[] | null = null;
  const t: TryRun = openTry(p, base, doc, { signal: o.signal, onPrint: text => {
    if (text.startsWith(MARK)) collecting?.push(text.slice(1));
    else printed.push(text.replace(/\r?\n$/, ''));
  } });
  const stepMs = o.stepMs ?? PROBE_STEP_MS;
  const g = `${form.name}.${gameDef.name}`;
  try {
    try { await t.session.start(); } catch { /* an error comes through onBreak */ }
    await settle(o.warmupMs ?? PROBE_WARMUP_MS);
    if (o.signal?.aborted) return null;
    const error = () => { const f = t.found(); return f ? `${f.error.compile ? 'compile error' : `run-time error ${f.error.number}`} (${f.error.description}) in ${f.error.procName ?? 'the declarations'}, line ${f.error.line}` : undefined; };
    const value = async (expr: string): Promise<number> => num(await t.session.immediate(`? ${g}.${expr}`).catch(() => '0'));
    const startError = error();
    const camX = await value('CameraX'), camY = await value('CameraY'), zoom = (await value('Zoom')) || 1;
    const ww = await value('WorldWidth'), wh = await value('WorldHeight');
    const [sw, sh] = gameScreen(await value('ScreenWidth'), await value('ScreenHeight'),
      twipsToPx(Number(gameDef.props.Width) || 0), twipsToPx(Number(gameDef.props.Height) || 0)).map(Math.round);
    const camera = `${gameDef.name}: screen ${sw} x ${sh} px, CameraX = ${camX}, CameraY = ${camY}, Zoom = ${zoom}${ww || wh ? `, world ${ww} x ${wh}` : ''}.`;

    // the sprites, read with one Immediate command
    collecting = [];
    await t.session.immediate(`For Each vbProbeS In ${g}.Sprites(): Debug.Print Chr(1); vbProbeS.Name; Chr(9); vbProbeS.Tag; Chr(9); vbProbeS.X; Chr(9); vbProbeS.Y; Chr(9); vbProbeS.Visible; Chr(9); vbProbeS.Fixed: Next`).catch(() => '');
    const all: ProbeSprite[] = collecting.map(line => {
      const [name, tag, x, y, visible, fixed] = line.replace(/\r?\n$/, '').split('\t').map(s => s.trim());
      return { name, tag, x: num(x), y: num(y), visible: /true/i.test(visible), fixed: /true/i.test(fixed) };
    });
    collecting = null;
    const screenOf = (s: ProbeSprite): [number, number] => (s.fixed ? [s.x, s.y] : [(s.x - camX) * zoom, (s.y - camY) * zoom]);
    const inView = all.filter(s => s.visible && !s.fixed).filter(s => { const [x, y] = screenOf(s); return x >= 0 && y >= 0 && x <= sw && y <= sh; });
    // the sprites the request names come first, then those nearest the middle of the screen
    const words = new Set((request.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length >= 3));
    const named = (s: ProbeSprite) => [...words].some(w => `${s.name} ${s.tag}`.toLowerCase().includes(w.replace(/s$/, '')));
    const mid = (s: ProbeSprite) => { const [x, y] = screenOf(s); return Math.hypot(x - sw / 2, y - sh / 2); };
    inView.sort((a, b) => Number(named(b)) - Number(named(a)) || mid(a) - mid(b));

    const canvas = t.box.querySelector<HTMLElement>(`[data-control-id="${gameDef.id}"] canvas`);
    const send = (detail: Record<string, unknown>) => canvas?.dispatchEvent(new CustomEvent('vbuseraction', { bubbles: true, detail }));
    const world = (x: number, y: number) => `X = ${round(camX + x / zoom)}, Y = ${round(camY + y / zoom)}`;
    const ticking = await tickingVariables(t, form.name, stepMs);
    const actions: ProbeAction[] = [];
    const act = async (what: string, got: string, input: () => Promise<void>) => {
      if (o.signal?.aborted || t.ended() || t.found()) return;
      const before = new Map(t.session.moduleVariables(form.name, 200).map(v => [v.name, v.value]));
      const from = printed.length;
      o.onStep?.(what);
      await input();
      await settle(stepMs);
      const after = t.session.moduleVariables(form.name, 200);
      const changed = after.filter(v => before.get(v.name) !== v.value && !ticking.has(v.name))
        .slice(0, MAX_CHANGES).map(v => `${v.name} ${before.get(v.name) ?? '?'} -> ${v.value}`);
      actions.push({ what, got, changed, printed: printed.slice(from), error: error() });
    };
    const target = inView[0];
    const [cx, cy] = target ? screenOf(target).map(round) : [round(sw / 2), round(sh / 2)];
    const on = target ? ` on sprite "${target.name}"${target.tag ? ` (tag ${target.tag})` : ''} at world ${target.x}, ${target.y}` : ' in the middle of the screen';
    await act(`Left click at screen (${cx}, ${cy})${on}`, `${gameDef.name}_MouseDown and _MouseUp got Button = 1, ${world(cx, cy)} (world positions), then ${gameDef.name}_Click.`, async () => {
      send({ verb: 'mouse', kind: 'down', button: 1, shift: 0, x: cx, y: cy });
      await settle(30);
      send({ verb: 'mouse', kind: 'up', button: 1, shift: 0, x: cx, y: cy });
    });
    if (DRAG_WORDS.test(request) || /select|velg/i.test(request)) {
      // a box around the first few sprites in view, from above left to below right
      const box = inView.slice(0, 4).map(screenOf);
      const [x1, y1] = box.length ? [Math.min(...box.map(b => b[0])) - 12, Math.min(...box.map(b => b[1])) - 12] : [sw * 0.3, sh * 0.3];
      const [x2, y2] = box.length ? [Math.max(...box.map(b => b[0])) + 12, Math.max(...box.map(b => b[1])) + 12] : [sw * 0.7, sh * 0.7];
      const [a, b, c, d] = [x1, y1, x2, y2].map(v => round(Math.max(0, v)));
      await act(`Left drag from screen (${a}, ${b}) to (${c}, ${d})${box.length ? ` around ${box.length} sprite${box.length > 1 ? 's' : ''}` : ''}`,
        `MouseDown got ${world(a, b)}, MouseMove went to ${world(round((a + c) / 2), round((b + d) / 2))} and ${world(c, d)}, MouseUp got ${world(c, d)}.`, async () => {
          send({ verb: 'mouse', kind: 'down', button: 1, shift: 0, x: a, y: b });
          await settle(30);
          send({ verb: 'mouse', kind: 'move', button: 0, shift: 0, x: round((a + c) / 2), y: round((b + d) / 2) });
          await settle(30);
          send({ verb: 'mouse', kind: 'move', button: 0, shift: 0, x: c, y: d });
          await settle(30);
          send({ verb: 'mouse', kind: 'up', button: 1, shift: 0, x: c, y: d, click: false });
        });
    }
    if (RIGHT_WORDS.test(request)) {
      const [rx, ry] = [round(Math.min(sw - 1, cx + sw / 4)), round(Math.min(sh - 1, cy + sh / 6))];
      await act(`Right click at screen (${rx}, ${ry})`, `MouseDown and MouseUp got Button = 2, ${world(rx, ry)}.`, async () => {
        send({ verb: 'mouse', kind: 'down', button: 2, shift: 0, x: rx, y: ry });
        await settle(30);
        send({ verb: 'mouse', kind: 'up', button: 2, shift: 0, x: rx, y: ry, click: false });
      });
    }
    return { game: `${form.name}.${gameDef.name}`, camera, sprites: inView.slice(0, MAX_SPRITES), spriteCount: all.length, actions, startError,
      printed: printed.slice(0, 20) };
  } finally { t.dispose(); }
}

const round = (n: number) => Math.round(n * 10) / 10;

/** The probe of a Game3DView: its camera and objects, a left click in the middle of the screen (and a drag and a right click when
 *  the request is about them), with the object ObjectAt finds under each. */
async function probe3d(p: Project, form: FormDef, gameDef: ControlDef, base: Backend, doc: Document, request: string,
  o: { signal?: AbortSignal; warmupMs?: number; stepMs?: number; onStep?: (what: string) => void }): Promise<ProbeResult | null> {
  p.startupForm = form.name;
  const printed: string[] = [];
  let collecting: string[] | null = null;
  const t: TryRun = openTry(p, base, doc, { signal: o.signal, onPrint: text => {
    if (text.startsWith(MARK)) collecting?.push(text.slice(1));
    else printed.push(text.replace(/\r?\n$/, ''));
  } });
  const stepMs = o.stepMs ?? PROBE_STEP_MS;
  const g = `${form.name}.${gameDef.name}`;
  try {
    try { await t.session.start(); } catch { /* an error comes through onBreak */ }
    await settle(o.warmupMs ?? PROBE_WARMUP_MS);
    if (o.signal?.aborted) return null;
    const error = () => { const f = t.found(); return f ? `${f.error.compile ? 'compile error' : `run-time error ${f.error.number}`} (${f.error.description}) in ${f.error.procName ?? 'the declarations'}, line ${f.error.line}` : undefined; };
    const value = async (expr: string): Promise<number> => num(await t.session.immediate(`? ${g}.${expr}`).catch(() => '0'));
    const startError = error();
    const sw = Math.round(await value('ScreenWidth')) || 320, sh = Math.round(await value('ScreenHeight')) || 240;
    const camera = `${gameDef.name}: screen ${sw} x ${sh} px, camera at ${round(await value('CameraX'))}, ${round(await value('CameraY'))}, ${round(await value('CameraZ'))}`
      + ` (X, Y, Z), CameraYaw = ${round(await value('CameraYaw'))}, CameraPitch = ${round(await value('CameraPitch'))}. Mouse positions are screen px.`;
    collecting = [];
    await t.session.immediate(`For Each vbProbeO In ${g}.Objects(): Debug.Print Chr(1); vbProbeO.Name; Chr(9); vbProbeO.Tag; Chr(9); vbProbeO.X; Chr(9); vbProbeO.Y; Chr(9); vbProbeO.Z; Chr(9); vbProbeO.Visible: Next`).catch(() => '');
    const all: ProbeSprite[] = collecting.map(line => {
      const [name, tag, x, y, z, visible] = line.replace(/\r?\n$/, '').split('\t').map(s => s.trim());
      return { name, tag, x: round(num(x)), y: round(num(y)), z: round(num(z)), visible: /true/i.test(visible), fixed: false };
    });
    collecting = null;
    // the objects the request names first
    const words = new Set((request.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(w => w.length >= 3));
    const named = (s: ProbeSprite) => [...words].some(w => `${s.name} ${s.tag}`.toLowerCase().includes(w.replace(/s$/, '')));
    const listed = [...all].sort((a, b) => Number(named(b)) - Number(named(a)));
    /** The object ObjectAt finds at a screen point, as text. */
    const at = async (x: number, y: number): Promise<string> => {
      collecting = [];
      await t.session.immediate(`Set vbProbeHit = ${g}.ObjectAt(${x}, ${y}): If vbProbeHit Is Nothing Then Debug.Print Chr(1) Else Debug.Print Chr(1); vbProbeHit.Name; Chr(9); vbProbeHit.Tag`).catch(() => '');
      const [name, tag] = (collecting[0] ?? '').replace(/\r?\n$/, '').split('\t').map(s => s.trim());
      collecting = null;
      return name ? `"${name}"${tag ? ` (tag ${tag})` : ''}` : 'nothing';
    };
    const canvas = t.box.querySelector<HTMLElement>(`[data-control-id="${gameDef.id}"] canvas`);
    const send = (detail: Record<string, unknown>) => canvas?.dispatchEvent(new CustomEvent('vbuseraction', { bubbles: true, detail }));
    const ticking = await tickingVariables(t, form.name, stepMs);
    const actions: ProbeAction[] = [];
    const act = async (what: string, got: string, input: () => Promise<void>) => {
      if (o.signal?.aborted || t.ended() || t.found()) return;
      const before = new Map(t.session.moduleVariables(form.name, 200).map(v => [v.name, v.value]));
      const from = printed.length;
      o.onStep?.(what);
      await input();
      await settle(stepMs);
      const after = t.session.moduleVariables(form.name, 200);
      const changed = after.filter(v => before.get(v.name) !== v.value && !ticking.has(v.name))
        .slice(0, MAX_CHANGES).map(v => `${v.name} ${before.get(v.name) ?? '?'} -> ${v.value}`);
      actions.push({ what, got, changed, printed: printed.slice(from), error: error() });
    };
    const click = async (button: number, x: number, y: number) => {
      send({ verb: 'mouse', kind: 'down', button, shift: 0, x, y });
      await settle(30);
      send({ verb: 'mouse', kind: 'up', button, shift: 0, x, y, ...(button === 1 ? {} : { click: false }) });
    };
    const [cx, cy] = [round(sw / 2), round(sh / 2)];
    await act(`Left click in the middle of the screen (${cx}, ${cy}), where ObjectAt finds ${await at(cx, cy)}`,
      `${gameDef.name}_MouseDown and _MouseUp got Button = 1, X = ${cx}, Y = ${cy} (screen px), then ${gameDef.name}_Click.`, () => click(1, cx, cy));
    if (DRAG_WORDS.test(request) || /select|velg/i.test(request)) {
      const [a, b, c, d] = [sw * 0.3, sh * 0.3, sw * 0.7, sh * 0.7].map(round);
      await act(`Left drag from screen (${a}, ${b}) to (${c}, ${d})`, `MouseDown got X = ${a}, Y = ${b}, MouseMove went to ${c}, ${d}, MouseUp got X = ${c}, Y = ${d} (screen px).`, async () => {
        send({ verb: 'mouse', kind: 'down', button: 1, shift: 0, x: a, y: b });
        await settle(30);
        send({ verb: 'mouse', kind: 'move', button: 0, shift: 0, x: c, y: d });
        await settle(30);
        send({ verb: 'mouse', kind: 'up', button: 1, shift: 0, x: c, y: d, click: false });
      });
    }
    if (RIGHT_WORDS.test(request)) {
      const [rx, ry] = [round(sw * 0.75), round(sh * 0.6)];
      await act(`Right click at screen (${rx}, ${ry}), where ObjectAt finds ${await at(rx, ry)}`, `MouseDown and MouseUp got Button = 2, X = ${rx}, Y = ${ry} (screen px).`, () => click(2, rx, ry));
    }
    return { game: g, camera, sprites: listed.slice(0, MAX_SPRITES), spriteCount: all.length, actions, startError, printed: printed.slice(0, 20), is3d: true };
  } finally { t.dispose(); }
}

/** The form's variables that change by themselves (a tick counter, a timer): left out of what an action changed. */
async function tickingVariables(t: TryRun, formName: string, ms: number): Promise<Set<string>> {
  const a = new Map(t.session.moduleVariables(formName, 200).map(v => [v.name, v.value]));
  await settle(ms);
  return new Set(t.session.moduleVariables(formName, 200).filter(v => a.get(v.name) !== v.value).map(v => v.name));
}

/** The game form of a request (a GameView or Game3DView on it): the form itself (form mode, or its code), else none. */
export const gameFormOf = (p: Project, itemId: string): FormDef | null => {
  const f = p.forms.find(x => x.id === itemId);
  return f?.controls.some(isGame) ? f : null;
};
