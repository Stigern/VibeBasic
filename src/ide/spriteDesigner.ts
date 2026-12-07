// The sprite designer (Tools > Sprite Designer..., and Edit Sprite... in the code window's menu): makes a GameView look such as
// "sprite:alien:color=green,seed=3" or "pixels:.rr.|rrrr:r=red" without writing it by hand. The look text is the one source of
// truth: the preset controls, the variants, the pixel editor and the text box all write it, and everything is shown again from it.
// "Describe with AI" asks the configured AI for a few looks (ai/spritePrompt.ts). OK returns the look; the caller puts it in the
// code (one undo step) or on the clipboard.
import type { Backend } from '../backend/backend';
import type { FileSystemApi } from '../lang/fileio/fsApi';
import { loadAiSettings } from '../ai/settings';
import { EFFORT_LABELS, EFFORT_LEVELS } from '../ai/effortLevels';
import { answerProgress } from '../ai/progress';
import { askSmall, smallBudget, type SmallTune } from '../ai/smallRequest';
import {
  buildSpriteRequest, parseSpriteReply, repairSpriteRequest, SPRITE_EFFORT, SPRITE_EFFORT_HINTS, SPRITE_VIEW_HINTS, SPRITE_VIEW_LABELS, SPRITE_VIEWS,
  type SpriteIdea, type SpriteView,
} from '../ai/spritePrompt';
import { StreamLog } from '../ai/streamLog';
import type { EffortLevel } from '../ai/types';
import { pingOnce, statsPanel, StreamStats } from '../ai/waitStats';
import { parseColor, rgbHex } from '../sprite/colors';
import { generateSprite, sheetRgba, type SpriteSheet } from '../sprite/generate';
import { encodePng } from '../sprite/png';
import { BUILTIN_PALETTE } from '../sprite/pixels';
import {
  addColor, addFrame, colorOf, EMPTY, fillCells, height, modelFromSheet, readPixels, removeFrame, resize, setCell, width, writePixels,
  type PixelModel,
} from '../sprite/pixelEdit';
import { PRESETS, PRESET_NAMES, type Group } from '../sprite/presets';
import { lookName, namedLook, spriteKey, spriteNameProblem } from '../sprite/library';
import { setSpriteCmd } from '../model/commands';
import { autoOutline, isSpriteLook, parseSprite, partsAccent, writePreset, type Flip, type PresetSpec } from '../sprite/recipe';
import { showDialog98 } from '../ui98/dialogs';
import { h } from '../ui98/dom';
import { getCodeWindow } from './codeWindow';
import type { IdeState } from './ideState';
import './spriteDesigner.css';

export const DEFAULT_LOOK = 'sprite:hero';
const escapeLook = (look: string): string => look.replace(/"/g, '""');
const GROUPS: [Group, string][] = [['character', 'Characters'], ['vehicle', 'Vehicles'], ['item', 'Items'], ['scenery', 'Scenery'], ['effect', 'Effects']];
const VARIANT_COUNT = 16;

/** The view and Effort of Describe with AI, kept between designers and sessions. */
const ASK_KEY = 'vibebasic.spriteDesigner.ask';
interface AskChoice { view: SpriteView; effort: EffortLevel }
function loadAskChoice(): AskChoice {
  const def: AskChoice = { view: 'any', effort: 'normal' };
  try {
    const v = JSON.parse(localStorage.getItem(ASK_KEY) ?? '{}') as Partial<AskChoice>;
    return { view: SPRITE_VIEWS.includes(v.view!) ? v.view! : def.view, effort: EFFORT_LEVELS.includes(v.effort!) ? v.effort! : def.effort };
  } catch { return def; }
}
function saveAskChoice(c: AskChoice): void { try { localStorage.setItem(ASK_KEY, JSON.stringify(c)); } catch { /* storage unavailable */ } }

/** Sheets by look, so redrawing the variants and the preview does not generate them again. */
const sheets = new Map<string, SpriteSheet | null>();
export function sheetOf(look: string): SpriteSheet | null {
  if (sheets.has(look)) return sheets.get(look)!;
  let s: SpriteSheet | null = null;
  try { s = generateSprite(look); } catch { s = null; }
  if (sheets.size > 400) sheets.clear();
  sheets.set(look, s);
  return s;
}

/** Draws one frame of a sheet into a canvas, as large as fits in whole pixels, centred, on `bg` (null: a checkerboard). */
export function drawSheet(canvas: HTMLCanvasElement, sheet: SpriteSheet | null, frame: number, bg: string | null = null): void {
  const g = canvas.getContext?.('2d');
  if (!g) return;
  const { width: W, height: H } = canvas;
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, W, H); }
  else for (let y = 0; y < H; y += 8) for (let x = 0; x < W; x += 8) { g.fillStyle = (x + y) % 16 ? '#cfcfcf' : '#f0f0f0'; g.fillRect(x, y, 8, 8); }
  if (!sheet) return;
  const k = Math.max(1, Math.floor(Math.min(W / sheet.w, H / sheet.h)));
  const ox = Math.floor((W - sheet.w * k) / 2), oy = Math.floor((H - sheet.h * k) / 2);
  const { rgba } = sheetRgba(sheet, 1, frame);
  for (let y = 0; y < sheet.h; y++) for (let x = 0; x < sheet.w; x++) {
    const i = (y * sheet.w + x) * 4;
    if (!rgba[i + 3]) continue;
    g.fillStyle = `rgb(${rgba[i]},${rgba[i + 1]},${rgba[i + 2]})`;
    g.fillRect(ox + x * k, oy + y * k, k, k);
  }
}

/** Writes bytes to a file through the backend's file system. */
async function writeFile(backend: Backend, path: string, bytes: Uint8Array): Promise<void> {
  const fs = backend as unknown as FileSystemApi;
  const { id } = await fs.fioOpen(path, 'output', '');
  try { await fs.fioWrite(id, 0, bytes); } finally { await fs.fioClose(id); }
}

let choiceIds = 0;
/** A radio button or check box with its label after it, as 98.css draws them. */
function choice(type: 'radio' | 'checkbox', name: string, label: string, aria: string, checked = false) {
  const id = `spd98-choice-${++choiceIds}`;
  const input = h('input', { type, id, ...(name ? { name } : {}), checked, 'aria-label': aria }) as HTMLInputElement;
  return { input, el: h('span', { class: 'spd98-choice' }, input, h('label', { for: id }, label)) };
}

const hexOf = (text: string | null, def = '#000000'): string => { const c = text ? parseColor(text) : null; return c ? rgbHex(c) : def; };

export interface SpriteDesignerOptions {
  backend: Backend;
  /** The look to start from (a code window's string at the cursor); DEFAULT_LOOK without one. */
  look?: string;
  /** The OK button's label ("Insert", "Replace", "Copy"). */
  okLabel?: string;
  /** The Project Explorer has nowhere to return an inline look, so an unsaved name needs an explicit save. */
  projectOnly?: boolean;
  /** The project's named sprites (sprite/library.ts): the list to open one from, and the names a new one must not take. */
  sprites?: () => Readonly<Record<string, string>>;
  /** A named sprite to edit ("@player" at the cursor, a row of the Project Explorer): its look is the start, unless `look` is given. */
  name?: string;
  /** Saves `look` under `name` in the project (`from`: its name before, when renamed), as one undo step. Without it the
   *  designer has no Project sprite box. */
  save?: (name: string, look: string, from?: string) => void;
  /** Use in Ask AI...: the sprite was saved under `name` and the designer closed; opens Ask AI about it. */
  askAi?: (name: string) => void;
}

/**
 * Opens the designer; resolves with the look on OK, or null. With a named sprite open (its name in the Name box), OK saves
 * the look to it and resolves with "@name", the look to use in code.
 */
export async function editSprite(doc: Document, o: SpriteDesignerOptions): Promise<string | null> {
  const projectSprites = () => o.sprites?.() ?? {};
  /** The named sprite open in the designer (saved, chosen in the list, or the one asked for). */
  let editing = o.name !== undefined ? spriteKey(projectSprites(), o.name) : undefined;
  const given = o.look ?? (editing !== undefined ? projectSprites()[editing] : undefined);
  const start = given && parseSprite(given).spec ? given.trim() : DEFAULT_LOOK;
  let look = start;
  let lastPreset = parseSprite(start).spec?.kind === 'preset' ? start : DEFAULT_LOOK;
  let shown: SpriteSheet | null = sheetOf(start);
  let anim = '';
  let frameTick = 0;
  let variantBase = 1;
  let pen = 'r';
  let tool: 'pencil' | 'fill' = 'pencil';
  let editFrame = 0;

  // ---- preview
  const preview = h('canvas', { class: 'spd98-preview', width: '192', height: '192', 'aria-label': 'Preview' }) as HTMLCanvasElement;
  const animSel = h('select', { 'aria-label': 'Animation' });
  const bgSel = h('select', { 'aria-label': 'Background' },
    h('option', { value: '#302020' }, 'Game'), h('option', { value: '' }, 'Checks'), h('option', { value: '#ffffff' }, 'White'), h('option', { value: '#000000' }, 'Black'));
  const sizeInfo = h('div', { class: 'spd98-info' });

  // ---- kind
  const kindPreset = choice('radio', 'spd98-kind', 'Preset', 'Preset sprite', true), kindPixels = choice('radio', 'spd98-kind', 'Pixels', 'Pixel sprite');

  // ---- preset controls
  const presetSel = h('select', { 'aria-label': 'Preset' }, ...GROUPS.map(([g, label]) => h('optgroup', { label },
    ...PRESET_NAMES.filter(n => PRESETS[n].group === g).map(n => h('option', { value: n, title: PRESETS[n].about }, n)))));
  const seed = h('input', { type: 'number', min: '0', step: '1', class: 'spd98-num', 'aria-label': 'Seed' }) as HTMLInputElement;
  const nextSeed = h('button', { type: 'button', title: 'The next variant' }, 'Next');
  const color = h('input', { type: 'color', 'aria-label': 'Color' }) as HTMLInputElement;
  const color2 = h('input', { type: 'color', 'aria-label': 'Accent color' }) as HTMLInputElement;
  const outlineSel = h('select', { 'aria-label': 'Outline' },
    h('option', { value: 'auto' }, 'Auto'), h('option', { value: 'none' }, 'None'), h('option', { value: 'black' }, 'Black'), h('option', { value: 'white' }, 'White'));
  const range = (label: string, min: number, max: number, step: number, aria = label) => {
    const input = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': aria }) as HTMLInputElement;
    const value = h('span', { class: 'spd98-value' });
    return { input, value, el: h('label', { class: 'spd98-slider' }, h('span', {}, label), input, value) };
  };
  const size = range('Size', 1, 8, 1), detail = range('Detail', 0, 1, 0.05), shade = range('Shade', 0, 1, 0.05);
  const flipSel = h('select', { 'aria-label': 'Flip' }, h('option', { value: '' }, 'None'), h('option', { value: 'x' }, 'X'), h('option', { value: 'y' }, 'Y'), h('option', { value: 'xy' }, 'XY'));
  const speed = h('input', { type: 'number', min: '0', max: '30', step: '1', class: 'spd98-num', placeholder: 'auto', 'aria-label': 'Speed' }) as HTMLInputElement;
  const variants = h('div', { class: 'spd98-variants', role: 'listbox', 'aria-label': 'Variants' });
  // the parts of a preset built from parts (animal, person): a list for each, made again when the preset changes
  const partsRow = h('div', { class: 'spd98-row spd98-parts', hidden: true });
  let partsOf = '';
  const renderParts = (spec: PresetSpec) => {
    const defs = PRESETS[spec.preset].parts;
    partsRow.hidden = !defs;
    if (!defs) { partsOf = ''; partsRow.replaceChildren(); return; }
    if (partsOf !== spec.preset) {
      partsOf = spec.preset;
      partsRow.replaceChildren(...Object.entries(defs).map(([part, words]) => {
        const sel = h('select', { 'aria-label': `Part ${part}`, 'data-part': part }, ...words.map(w => h('option', { value: w }, w))) as HTMLSelectElement;
        sel.addEventListener('change', () => editPreset(s => ({ ...s, parts: { ...s.parts, [part]: sel.value } })));
        return h('label', {}, `${part[0].toUpperCase()}${part.slice(1)}: `, sel);
      }));
    }
    for (const sel of partsRow.querySelectorAll('select')) (sel as HTMLSelectElement).value = spec.parts[(sel as HTMLSelectElement).dataset.part!] ?? '';
  };
  const moreVariants = h('button', { type: 'button', title: 'Sixteen more seeds' }, 'More');
  const toPixels = h('button', { type: 'button', title: 'Turn this sprite into a pixel grid to draw on' }, 'Convert to pixels');

  // ---- pixel editor
  const swatches = h('div', { class: 'spd98-swatches', role: 'listbox', 'aria-label': 'Palette' });
  const newColor = h('input', { type: 'color', value: '#ff8800', 'aria-label': 'New color' }) as HTMLInputElement;
  const addColorBtn = h('button', { type: 'button', title: 'Add this colour to the palette' }, 'Add');
  const pencil = choice('radio', 'spd98-tool', 'Pencil', 'Pencil', true), fill = choice('radio', 'spd98-tool', 'Fill', 'Fill');
  const mirror = choice('checkbox', '', 'Mirror', 'Mirror');
  const grid = h('canvas', { class: 'spd98-grid', width: '256', height: '256', 'aria-label': 'Pixel grid' }) as HTMLCanvasElement;
  const prevFrame = h('button', { type: 'button', 'aria-label': 'Previous frame' }, '<');
  const nextFrame = h('button', { type: 'button', 'aria-label': 'Next frame' }, '>');
  const frameLabel = h('span', { class: 'spd98-frame' });
  const addFrameBtn = h('button', { type: 'button', title: 'A copy of this frame after it' }, 'Add frame');
  const removeFrameBtn = h('button', { type: 'button' }, 'Remove');
  const gridW = h('input', { type: 'number', min: '1', max: '64', class: 'spd98-num', 'aria-label': 'Grid width' }) as HTMLInputElement;
  const gridH = h('input', { type: 'number', min: '1', max: '64', class: 'spd98-num', 'aria-label': 'Grid height' }) as HTMLInputElement;
  const pixSize = range('Size', 1, 8, 1), pixShade = range('Shade', 0, 1, 0.05, 'Pixels shade');
  const pixClean = choice('checkbox', '', 'Clean', 'Clean up holes and lone pixels');
  const pixOutline = h('select', { 'aria-label': 'Pixels outline' }, h('option', { value: '' }, 'None'), h('option', { value: 'black' }, 'Black'), h('option', { value: 'white' }, 'White'));

  // ---- look text, files, AI
  const lookText = h('input', { type: 'text', class: 'spd98-look', spellcheck: false, 'aria-label': 'Look' }) as HTMLInputElement;
  const message = h('div', { class: 'spd98-message', role: 'status' });
  const copy = h('button', { type: 'button', title: 'Copy the look, with quotes, to paste in code' }, 'Copy look');
  const exportPng = h('button', { type: 'button', title: 'Every frame, left to right, at its size' }, 'Export PNG...');
  const describe = h('input', { type: 'text', class: 'spd98-describe', placeholder: 'a small purple bat with big eyes', 'aria-label': 'Describe the sprite' }) as HTMLInputElement;
  const ask = h('button', { type: 'button' }, 'Ask AI');
  const aiStatus = h('div', { class: 'spd98-ai-status', role: 'status', 'aria-live': 'polite' });
  const ideas = h('div', { class: 'spd98-ideas' });
  let asking: AbortController | null = null;
  // how the game is seen and how hard the AI works on the design
  const askChoice = loadAskChoice();
  const viewSel = h('select', { 'aria-label': 'View' }, ...SPRITE_VIEWS.map(v => h('option', { value: v, title: SPRITE_VIEW_HINTS[v] }, SPRITE_VIEW_LABELS[v]))) as HTMLSelectElement;
  const effortSel = h('select', { 'aria-label': 'Effort' }, ...EFFORT_LEVELS.map(e => h('option', { value: e, title: SPRITE_EFFORT_HINTS[e] }, EFFORT_LABELS[e]))) as HTMLSelectElement;
  viewSel.value = askChoice.view; effortSel.value = askChoice.effort;
  const askNote = h('div', { class: 'spd98-ai-note' });
  const showAskNote = () => {
    const e = effortSel.value as EffortLevel;
    askNote.textContent = `${SPRITE_VIEW_HINTS[viewSel.value as SpriteView]} ${SPRITE_EFFORT_HINTS[e]} ${SPRITE_EFFORT[e].variants} ideas.`;
  };
  for (const sel of [viewSel, effortSel]) sel.addEventListener('change', () => { saveAskChoice({ view: viewSel.value as SpriteView, effort: effortSel.value as EffortLevel }); showAskNote(); });
  showAskNote();
  // while the AI works: a moving bar, live numbers (waitStats.ts) and what it writes, thinking in grey
  const busy = h('div', { class: 'spd98-busy', hidden: true }, h('div', {}));
  const panel = statsPanel();
  const streamBox = h('div', { class: 'spd98-stream', 'aria-readonly': 'true' });
  const live = h('div', { class: 'spd98-live', hidden: true }, busy, panel.el,
    h('details', { class: 'spd98-stream-row' }, h('summary', {}, 'What the AI writes'), streamBox));

  const presetPanel = h('div', { class: 'spd98-panel' },
    h('div', { class: 'spd98-row' }, h('label', {}, 'Preset: ', presetSel), h('label', {}, 'Seed: ', seed), nextSeed),
    partsRow,
    h('div', { class: 'spd98-row' }, h('label', {}, 'Color: ', color), h('label', {}, 'Accent: ', color2), h('label', {}, 'Outline: ', outlineSel)),
    size.el, detail.el, shade.el,
    h('div', { class: 'spd98-row' }, h('label', {}, 'Flip: ', flipSel), h('label', {}, 'Speed: ', speed)),
    h('div', { class: 'spd98-row spd98-between' }, h('span', {}, 'Variants (seeds):'), h('span', { class: 'spd98-row' }, moreVariants, toPixels)),
    variants);
  const pixelPanel = h('div', { class: 'spd98-panel', hidden: true },
    h('div', { class: 'spd98-row' }, swatches),
    h('div', { class: 'spd98-row' }, newColor, addColorBtn, pencil.el, fill.el, mirror.el),
    grid,
    h('div', { class: 'spd98-row' }, prevFrame, frameLabel, nextFrame, addFrameBtn, removeFrameBtn),
    h('div', { class: 'spd98-row' }, h('label', {}, 'Width: ', gridW), h('label', {}, 'Height: ', gridH), h('label', {}, 'Outline: ', pixOutline), pixClean.el),
    pixSize.el, pixShade.el);

  const presetSpec = (): PresetSpec | null => { const s = parseSprite(look).spec; return s?.kind === 'preset' ? s : null; };
  const pixelModel = (): PixelModel | null => readPixels(look);

  /** Sets the look (from a control) and shows it everywhere; `keepText`: the look box is being typed in. */
  const setLook = (text: string, keepText = false) => {
    look = text.trim();
    show(keepText);
  };

  const renderVariants = (spec: PresetSpec) => {
    variants.replaceChildren(...Array.from({ length: VARIANT_COUNT }, (_, i) => {
      const s = variantBase + i;
      const vLook = writePreset({ ...spec, seed: s });
      const c = h('canvas', { width: '40', height: '40', class: `spd98-variant${s === spec.seed ? ' sel' : ''}`, role: 'option', title: `seed=${s}`,
        'aria-selected': String(s === spec.seed), 'data-seed': String(s) }) as HTMLCanvasElement;
      drawSheet(c, sheetOf(vLook), 0, '#302020');
      c.addEventListener('click', () => setLook(vLook));
      return c;
    }));
  };

  const renderSwatches = (m: PixelModel) => {
    const chars = [...new Set([...m.palette.map(([k]) => k), ...Object.keys(BUILTIN_PALETTE)])];
    const sw = (ch: string, css: string | null, title: string) => {
      const el = h('button', { type: 'button', class: `spd98-swatch${ch === pen ? ' sel' : ''}`, title, 'aria-label': title, 'data-char': ch,
        style: css ? `background:${css}` : '' }, css ? '' : '×');
      el.addEventListener('click', () => { pen = ch; renderSwatches(m); });
      return el;
    };
    swatches.replaceChildren(sw(EMPTY, null, 'Eraser (.)'), ...chars.map(ch => { const c = colorOf(m, ch); return sw(ch, hexOf(c), `${ch} = ${c}`); }));
  };

  const cellSize = (m: PixelModel): number => Math.max(3, Math.floor(Math.min(256 / width(m), 256 / height(m))));
  const drawGrid = (m: PixelModel) => {
    const k = cellSize(m);
    grid.width = width(m) * k; grid.height = height(m) * k;
    const g = grid.getContext?.('2d');
    if (!g) return;
    const rows = m.frames[editFrame] ?? m.frames[0];
    rows.forEach((row, y) => [...row].forEach((ch, x) => {
      const c = colorOf(m, ch);
      g.fillStyle = c ? hexOf(c) : (x + y) % 2 ? '#d8d8d8' : '#f4f4f4';
      g.fillRect(x * k, y * k, k, k);
    }));
    if (k >= 6) {
      g.strokeStyle = 'rgba(0,0,0,0.12)';
      for (let x = 0; x <= width(m); x++) { g.beginPath(); g.moveTo(x * k + 0.5, 0); g.lineTo(x * k + 0.5, grid.height); g.stroke(); }
      for (let y = 0; y <= height(m); y++) { g.beginPath(); g.moveTo(0, y * k + 0.5); g.lineTo(grid.width, y * k + 0.5); g.stroke(); }
    }
    if (mirror.input.checked) { g.strokeStyle = '#ff00ff'; g.beginPath(); g.moveTo(grid.width / 2 + 0.5, 0); g.lineTo(grid.width / 2 + 0.5, grid.height); g.stroke(); }
  };

  const fillAnims = (sheet: SpriteSheet) => {
    const names = Object.keys(sheet.anims);
    const want = names.includes(anim) ? anim : sheet.idle ?? names[0] ?? '';
    animSel.replaceChildren(h('option', { value: '' }, '(still)'), ...names.map(n => h('option', { value: n }, n)));
    animSel.value = want;
    anim = want;
  };

  /** Shows the look in every control. */
  const show = (keepText = false) => {
    if (!keepText) lookText.value = look;
    const r = parseSprite(look);
    message.textContent = r.spec ? r.warnings.join(' ') : r.errors[0];
    message.classList.toggle('spd98-error', !r.spec);
    for (const b of [copy, exportPng]) (b as HTMLButtonElement).disabled = !r.spec;
    if (!r.spec) return;
    const sheet = sheetOf(look);
    shown = sheet;
    if (sheet) {
      fillAnims(sheet);
      sizeInfo.textContent = `${sheet.w} x ${sheet.h} pixels, ${sheet.frames} ${sheet.frames === 1 ? 'frame' : 'frames'}, ${sheet.w * sheet.size} x ${sheet.h * sheet.size} in the game`;
    }
    const isPreset = r.spec.kind === 'preset';
    kindPreset.input.checked = isPreset; kindPixels.input.checked = !isPreset;
    presetPanel.hidden = !isPreset; pixelPanel.hidden = isPreset;
    if (r.spec.kind === 'preset') {
      const s = r.spec;
      lastPreset = look;
      presetSel.value = s.preset;
      seed.value = String(s.seed);
      color.value = rgbHex(s.color); color2.value = rgbHex(s.color2);
      const hex = s.outline ? rgbHex(s.outline) : null;
      outlineSel.value = !writePreset(s).includes('outline=') ? 'auto' : hex === null ? 'none' : hex === '#000000' ? 'black' : hex === '#ffffff' ? 'white' : 'auto';
      size.input.value = String(s.size); size.value.textContent = String(s.size);
      detail.input.value = String(s.detail); detail.value.textContent = s.detail.toFixed(2);
      shade.input.value = String(s.shade); shade.value.textContent = s.shade.toFixed(2);
      flipSel.value = s.flip;
      speed.value = s.speed === null ? '' : String(s.speed);
      renderParts(s);
      renderVariants(s);
    } else {
      const m = pixelModel();
      if (!m) return;
      editFrame = Math.min(editFrame, m.frames.length - 1);
      frameLabel.textContent = `Frame ${editFrame + 1} of ${m.frames.length}`;
      gridW.value = String(width(m)); gridH.value = String(height(m));
      pixSize.input.value = String(m.size); pixSize.value.textContent = String(m.size);
      pixShade.input.value = String(m.shade); pixShade.value.textContent = String(Number(m.shade.toFixed(2)));
      pixClean.input.checked = m.clean;
      pixOutline.value = m.outline && ['black', 'white'].includes(m.outline.toLowerCase()) ? m.outline.toLowerCase() : m.outline ? 'black' : '';
      renderSwatches(m);
      drawGrid(m);
    }
    paintPreview();
  };

  const paintPreview = () => {
    const sheet = shown;
    const a = sheet && anim ? sheet.anims[anim] : null;
    const kind = parseSprite(look).spec?.kind;
    const frame = a ? a.frames[a.loop ? frameTick % a.frames.length : Math.min(frameTick, a.frames.length - 1)]
      : kind === 'pixels' ? editFrame : 0;
    drawSheet(preview, sheet, frame, bgSel.value || null);
  };
  // the preview's clock: frames advance at the animation's speed
  let lastTick = 0;
  const timer = setInterval(() => {
    const a = shown && anim ? shown.anims[anim] : null;
    if (!a) return;
    const now = Date.now();
    if (now - lastTick < 1000 / Math.max(1, a.fps)) return;
    lastTick = now;
    frameTick++;
    if (!a.loop && frameTick > a.frames.length + 6) frameTick = 0;   // play once, pause, again
    paintPreview();
  }, 30);

  // ---- events: preset
  const editPreset = (change: (s: PresetSpec) => PresetSpec) => { const s = presetSpec(); if (s) setLook(writePreset(change(s))); };
  presetSel.addEventListener('change', () => { anim = ''; variantBase = 1; setLook(`sprite:${presetSel.value}`); });
  seed.addEventListener('change', () => editPreset(s => ({ ...s, seed: Math.max(0, Math.round(Number(seed.value)) || 0) })));
  nextSeed.addEventListener('click', () => editPreset(s => ({ ...s, seed: s.seed + 1 })));
  color.addEventListener('input', () => editPreset(s => {
    const c = parseColor(color.value)!;
    const keepAuto = !writePreset(s).includes('outline=');
    // a preset built from parts keeps its accent as its colour, lighter, until the accent is set
    const autoAccent = !!PRESETS[s.preset].parts && !writePreset(s).includes('color2=');
    const next = { ...s, color: c, ...(autoAccent ? { color2: partsAccent(c) } : {}) };
    return keepAuto ? { ...next, outline: presetSpecOutline(next) } : next;
  }));
  color2.addEventListener('input', () => editPreset(s => ({ ...s, color2: parseColor(color2.value)! })));
  outlineSel.addEventListener('change', () => editPreset(s => ({ ...s, outline: outlineSel.value === 'auto' ? presetSpecOutline(s) : outlineSel.value === 'none' ? null : parseColor(outlineSel.value) })));
  size.input.addEventListener('input', () => editPreset(s => ({ ...s, size: Number(size.input.value) })));
  detail.input.addEventListener('input', () => editPreset(s => ({ ...s, detail: Number(detail.input.value) })));
  shade.input.addEventListener('input', () => editPreset(s => ({ ...s, shade: Number(shade.input.value) })));
  flipSel.addEventListener('change', () => editPreset(s => ({ ...s, flip: flipSel.value as Flip })));
  speed.addEventListener('change', () => editPreset(s => ({ ...s, speed: speed.value.trim() === '' ? null : Math.max(0, Math.min(30, Number(speed.value) || 0)) })));
  moreVariants.addEventListener('click', () => { variantBase += VARIANT_COUNT; const s = presetSpec(); if (s) renderVariants(s); });
  const convert = () => { const sheet = sheetOf(look); if (sheet) { editFrame = 0; setLook(writePixels(modelFromSheet(sheet))); } };
  toPixels.addEventListener('click', convert);
  kindPixels.input.addEventListener('change', () => { if (kindPixels.input.checked && presetSpec()) convert(); });
  kindPreset.input.addEventListener('change', () => { if (kindPreset.input.checked && !presetSpec()) setLook(lastPreset); });

  // ---- events: pixels
  const editPixels = (change: (m: PixelModel) => PixelModel) => { const m = pixelModel(); if (m) setLook(writePixels(change(m))); };
  const cellAt = (e: MouseEvent): [number, number] | null => {
    const m = pixelModel();
    if (!m) return null;
    const r = grid.getBoundingClientRect();
    const k = cellSize(m) * (r.width ? r.width / grid.width : 1);
    const x = Math.floor((e.clientX - r.left) / k), y = Math.floor((e.clientY - r.top) / k);
    return x >= 0 && y >= 0 && x < width(m) && y < height(m) ? [x, y] : null;
  };
  let painting: string | null = null;
  const paintAt = (e: MouseEvent) => {
    const at = cellAt(e);
    if (!at || painting === null) return;
    const ch = painting;
    editPixels(m => tool === 'fill' ? fillCells(m, editFrame, at[0], at[1], ch) : setCell(m, editFrame, at[0], at[1], ch, mirror.input.checked));
  };
  grid.addEventListener('mousedown', e => { e.preventDefault(); painting = e.button === 2 ? EMPTY : pen; paintAt(e); if (tool === 'fill') painting = null; });
  grid.addEventListener('mousemove', e => { if (painting !== null) paintAt(e); });
  grid.addEventListener('contextmenu', e => e.preventDefault());
  doc.addEventListener('mouseup', () => { painting = null; });
  pencil.input.addEventListener('change', () => { tool = 'pencil'; });
  fill.input.addEventListener('change', () => { tool = 'fill'; });
  mirror.input.addEventListener('change', () => { const m = pixelModel(); if (m) drawGrid(m); });
  addColorBtn.addEventListener('click', () => {
    const m = pixelModel();
    if (!m) return;
    const [next, ch] = addColor(m, newColor.value);
    pen = ch;
    setLook(writePixels(next));
  });
  prevFrame.addEventListener('click', () => { const m = pixelModel(); if (m) { editFrame = (editFrame + m.frames.length - 1) % m.frames.length; show(); } });
  nextFrame.addEventListener('click', () => { const m = pixelModel(); if (m) { editFrame = (editFrame + 1) % m.frames.length; show(); } });
  addFrameBtn.addEventListener('click', () => { editPixels(m => addFrame(m, editFrame)); editFrame++; show(); });
  removeFrameBtn.addEventListener('click', () => editPixels(m => removeFrame(m, editFrame)));
  gridW.addEventListener('change', () => editPixels(m => resize(m, Number(gridW.value), height(m))));
  gridH.addEventListener('change', () => editPixels(m => resize(m, width(m), Number(gridH.value))));
  pixSize.input.addEventListener('input', () => editPixels(m => ({ ...m, size: Number(pixSize.input.value) })));
  pixShade.input.addEventListener('input', () => editPixels(m => ({ ...m, shade: Number(pixShade.input.value) })));
  pixClean.input.addEventListener('change', () => editPixels(m => ({ ...m, clean: pixClean.input.checked })));
  pixOutline.addEventListener('change', () => editPixels(m => ({ ...m, outline: pixOutline.value || null })));

  // ---- events: look, preview, files
  lookText.addEventListener('input', () => setLook(lookText.value, true));
  animSel.addEventListener('change', () => { anim = animSel.value; frameTick = 0; paintPreview(); });
  bgSel.addEventListener('change', paintPreview);
  copy.addEventListener('click', () => { void o.backend.clipboardSetText(`"${escapeLook(look)}"`).then(() => { message.textContent = 'Copied. Paste it as the look of AddSprite.'; }, () => {}); });
  exportPng.addEventListener('click', () => { void (async () => {
    const sheet = sheetOf(look);
    if (!sheet) return;
    try {
      const name = parseSprite(look).spec?.kind === 'preset' ? (presetSpec()?.preset ?? 'sprite') : 'sprite';
      const path = await o.backend.showSaveDialog([{ name: 'PNG picture', extensions: ['png'] }], 'Export PNG', '', `${name}.png`);
      if (!path) return;
      const { rgba, w, h: hh } = sheetRgba(sheet, sheet.size);
      await writeFile(o.backend, path, encodePng(rgba, w, hh));
      message.textContent = sheet.frames > 1 ? `Saved ${path} (${sheet.frames} frames of ${sheet.w * sheet.size} x ${sheet.h * sheet.size}: use SetFrames).` : `Saved ${path}.`;
    } catch (e) { message.textContent = `Could not save the file: ${e instanceof Error ? e.message : String(e)}`; }
  })(); });

  // ---- Project sprite: a name for the look, saved in the project and used in code as "@name"
  const savedSel = h('select', { 'aria-label': 'Project sprites' }) as HTMLSelectElement;
  const nameBox = h('input', { type: 'text', class: 'spd98-name', spellcheck: false, maxlength: '40', placeholder: 'player', 'aria-label': 'Sprite name' }) as HTMLInputElement;
  nameBox.value = editing ?? o.name ?? '';
  const saveBtn = h('button', { type: 'button', title: 'Save this look in the project under the name; code uses it as "@name"' }, 'Save to project');
  const askAiBtn = h('button', { type: 'button', title: 'Save it, close the designer and open Ask AI about this sprite' }, 'Use in Ask AI...');
  const nameNote = h('div', { class: 'spd98-name-note', role: 'status' });
  let askAiName: string | null = null;
  const hasSavedName = () => editing !== undefined && nameBox.value.trim().toLowerCase() === editing.toLowerCase();
  const fillSaved = () => {
    const list = Object.keys(projectSprites()).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    savedSel.replaceChildren(h('option', { value: '' }, list.length ? '(new sprite)' : '(none saved yet)'), ...list.map(n => h('option', { value: n }, `@${n}`)));
    savedSel.value = editing ?? '';
  };
  const showName = () => {
    const name = nameBox.value.trim();
    nameNote.classList.remove('spd98-error');
    nameNote.textContent = hasSavedName()
      ? `Editing @${editing}: OK saves it; code uses "@${editing}" as the look.`
      : name ? `Save to project keeps it as @${name}.` : 'Name the sprite to keep it in the project and use it as "@name" in code and in Ask AI.';
  };
  /** Saves the look under the name in the box; false (and why, in the note) when it cannot. */
  const saveNamed = (): string | null => {
    const name = nameBox.value.trim();
    const problem = !parseSprite(look).spec ? 'The look has a mistake: fix it first.' : spriteNameProblem(projectSprites(), name, editing);
    if (problem) { nameNote.textContent = problem; nameNote.classList.add('spd98-error'); nameBox.focus(); return null; }
    o.save!(name, look, editing !== undefined && editing.toLowerCase() !== name.toLowerCase() ? editing : undefined);
    editing = name;
    fillSaved();
    showName();
    nameNote.textContent = `Saved as @${name}. Use "@${name}" as the look in code, or name @${name} in Ask AI.`;
    return name;
  };
  savedSel.addEventListener('change', () => {
    const name = savedSel.value;
    editing = name || undefined;
    nameBox.value = name;
    const saved = name ? projectSprites()[name] : undefined;
    if (saved) { anim = ''; editFrame = 0; variantBase = 1; setLook(saved); }
    showName();
  });
  nameBox.addEventListener('input', showName);
  nameBox.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); saveNamed(); } });
  saveBtn.addEventListener('click', () => { saveNamed(); });
  askAiBtn.addEventListener('click', () => {
    const name = saveNamed();
    if (name === null) return;
    askAiName = name;
    content.closest('.dlg98-overlay')?.dispatchEvent(new Event('dlg98-abort'));
  });
  fillSaved();
  showName();
  const projectBox = o.save ? [h('fieldset', { class: 'spd98-project' }, h('legend', {}, 'Project sprite'),
    h('div', { class: 'spd98-row' }, h('label', {}, 'Open: ', savedSel), h('label', {}, 'Name: ', nameBox)),
    h('div', { class: 'spd98-row' }, saveBtn, ...(o.askAi ? [askAiBtn] : [])), nameNote)] : [];

  // ---- Describe with AI
  const showIdeas = (found: SpriteIdea[]) => {
    ideas.replaceChildren(...found.map(idea => {
      const c = h('canvas', { width: '40', height: '40', class: 'spd98-idea-pic' }) as HTMLCanvasElement;
      drawSheet(c, sheetOf(idea.look), 0, '#302020');
      const use = h('button', { type: 'button' }, 'Use');
      use.addEventListener('click', () => { anim = ''; editFrame = 0; setLook(idea.look); });
      return h('div', { class: 'spd98-idea' }, c, h('span', { class: 'spd98-idea-name' }, idea.name), h('code', { title: idea.look }, idea.look), use);
    }));
  };
  ask.addEventListener('click', () => { void (async () => {
    if (asking) { asking.abort(); return; }
    const text = describe.value.trim();
    if (!text) { aiStatus.textContent = 'Describe the sprite first.'; describe.focus(); return; }
    const settings = await loadAiSettings(o.backend);
    if (!settings.model.trim()) { aiStatus.textContent = 'Set up the AI server first in Tools > Options > AI.'; return; }
    const ctrl = new AbortController();
    asking = ctrl;
    ask.textContent = 'Stop';
    const effort = effortSel.value as EffortLevel, view = viewSel.value as SpriteView;
    const profile = SPRITE_EFFORT[effort];
    aiStatus.textContent = `Asking ${settings.model} (${EFFORT_LABELS[effort]}${view === 'any' ? '' : `, ${SPRITE_VIEW_LABELS[view]}`})...`;
    ideas.replaceChildren();
    // the live numbers: a fresh count for each request (the repair round and the retry start again), the text goes on in one box
    const log = new StreamLog();
    log.attach(streamBox);
    let stats = new StreamStats(Date.now());
    const tune: SmallTune = {
      ...(profile.thinking ? { thinking: profile.thinking } : {}), maxTokens: profile.maxTokens,
      onDelta: (kind, t) => { log.add(kind, t); stats.add(kind, Date.now()); },
      onUsage: u => { stats.usage = u; },
    };
    const info = { baseUrl: settings.baseUrl, maxTokens: smallBudget(settings, tune) };
    let ping: number | null | undefined;
    void pingOnce(`${settings.baseUrl.trim()}|${settings.model.trim()}`, () => o.backend.aiListModels(settings.baseUrl, settings.apiKey)).then(ms => { ping = ms; }, () => {});
    // when it is over, Now says how it ended and Answer what came of it (the progress of a finished answer says nothing)
    let ended: { now: string; answer: string } | null = null;
    const refresh = () => {
      const rows = stats.lines(Date.now(), info, ping, ended ? null : answerProgress(log.answer()));
      panel.update(ended ? rows.flatMap(r => r[0] === 'Now:' ? [r, ['Answer:', ended!.answer] as [string, string]] : [r])
        .map(r => (r[0] === 'Now:' ? ['Now:', ended!.now] : r)) : rows);
    };
    live.hidden = false; busy.hidden = false;
    refresh();
    const ticker = setInterval(refresh, 250);
    const again = (line: string) => { refresh(); log.separator(line); stats = new StreamStats(Date.now()); };
    const t0 = Date.now();
    let tokens = 0;
    const count = () => { tokens += stats.usage?.completionTokens ?? stats.thinking + stats.answer; };
    const retry = () => { aiStatus.textContent = 'The AI thought too long; asking it to answer at once...'; count(); again('--- Asking again without long thinking ---'); };
    try {
      const first = buildSpriteRequest(text, profile.variants, { view, effort });
      let reply = await askSmall(o.backend, settings, first, ctrl.signal, retry, tune);
      let got = parseSpriteReply(reply);
      if (!got.sprites.length && got.problems.length) {
        aiStatus.textContent = `Fixing the answer: ${got.problems[0]}`;
        count(); again('--- Fixing the answer ---');
        reply = await askSmall(o.backend, settings, repairSpriteRequest(first, reply, got.problems), ctrl.signal, retry, tune);
        got = parseSpriteReply(reply);
      }
      count();
      showIdeas(got.sprites);
      ended = { now: 'Done', answer: got.sprites.length ? `${got.sprites.length} ${got.sprites.length === 1 ? 'idea' : 'ideas'}` : 'no usable sprite' };
      const took = `${((Date.now() - t0) / 1000).toFixed(1)} s, ${tokens.toLocaleString('en-US')} tokens`;
      aiStatus.textContent = got.sprites.length ? `${got.sprites.length} ${got.sprites.length === 1 ? 'idea' : 'ideas'} (${took}): Use one to edit it.`
        : `No usable sprite (${took}): ${got.problems[0] ?? 'empty answer'}`;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const stopped = ctrl.signal.aborted || m === 'cancelled';
      ended = { now: stopped ? 'Stopped' : 'Failed', answer: '-' };
      aiStatus.textContent = stopped ? 'Stopped.' : `The AI request failed: ${m}`;
    } finally {
      clearInterval(ticker);
      refresh();
      log.detach();
      busy.hidden = true;
      asking = null; ask.textContent = 'Ask AI';
    }
  })(); });
  describe.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); ask.click(); } });

  show();
  const content = h('div', { class: 'spd98' },
    h('div', { class: 'spd98-left' }, preview,
      h('div', { class: 'spd98-row' }, h('label', {}, 'Animation: ', animSel)),
      h('div', { class: 'spd98-row' }, h('label', {}, 'Background: ', bgSel)), sizeInfo),
    h('div', { class: 'spd98-right' },
      h('div', { class: 'spd98-row' }, kindPreset.el, kindPixels.el),
      presetPanel, pixelPanel,
      h('label', { class: 'spd98-row' }, 'Look:', lookText), message,
      h('div', { class: 'spd98-row' }, copy, exportPng),
      ...projectBox,
      h('fieldset', { class: 'spd98-ai' }, h('legend', {}, 'Describe with AI'),
        h('div', { class: 'spd98-row' }, describe, ask),
        h('div', { class: 'spd98-row' }, h('label', { title: 'How the game is seen' }, 'View: ', viewSel), h('label', { title: 'How hard the AI works on the design' }, 'Effort: ', effortSel)),
        askNote, aiStatus, live, ideas)));

  const canClose = () => {
    if (!parseSprite(look).spec) { lookText.focus(); return false; }
    if (!o.projectOnly || hasSavedName()) return true;
    nameNote.textContent = editing === undefined ? 'Name the sprite and click Save to project before clicking OK.'
      : `Click Save to project to rename this sprite, or restore the name ${editing} and click OK.`;
    nameNote.classList.add('spd98-error');
    nameBox.focus();
    return false;
  };
  try {
    const r = await showDialog98(doc, { title: 'Sprite Designer', content, placeKey: 'spriteDesigner', buttons: [
      { label: o.okLabel ?? 'OK', value: 'ok', default: true, canClose }, { label: 'Cancel', value: 'cancel', cancel: true }] });
    if (askAiName !== null) { o.askAi?.(askAiName); return null; }
    if (r !== 'ok') return null;
    // a named sprite open: OK keeps the look in it, and the code gets its name
    if (o.save && editing !== undefined && hasSavedName()) {
      if (projectSprites()[editing] !== look) o.save(editing, look);
      return `@${editing}`;
    }
    return look;
  } finally {
    clearInterval(timer);
    (asking as AbortController | null)?.abort();
  }
}

/** The automatic outline of a preset spec (its colour, much darker), or none for presets without one. */
const presetSpecOutline = (s: PresetSpec) => PRESETS[s.preset].outline === false ? null : autoOutline(s.color);

// ---------------------------------------------------------------------------------------------------------------
// Tools > Sprite Designer... and Edit Sprite...

/**
 * Opens the designer for the active code window: a string at the cursor is edited (a sprite look starts the designer from it)
 * and replaced in one undo step; elsewhere the look is inserted at the cursor in quotes. Without a code window, OK copies it.
 */
export async function spriteDesignerAction(state: IdeState, backend: Backend, doc: Document, o: { askAi?: (name: string) => void } = {}): Promise<void> {
  const v = state.activeView;
  const cw = v.kind === 'code' ? getCodeWindow(state, v.itemId) : null;
  const at = cw?.getCursor ? cw.getCursor() : null;
  const str = cw && at !== null ? stringAt(cw.getSource(), at) : null;
  // "@player" at the cursor: that project sprite
  const name = str ? lookName(str.text) ?? undefined : undefined;
  const look = await editSprite(doc, {
    backend, look: str && isSpriteLook(str.text) ? str.text : undefined, name,
    okLabel: !cw || at === null ? 'Copy' : str ? 'Replace' : 'Insert',
    ...projectSpriteOptions(state, o),
  });
  if (look === null) return;
  const quoted = escapeLook(look);
  if (cw && at !== null && state.mode === 'design') {
    if (str) cw.applyChange(str.from, str.to, quoted); else cw.applyChange(at, at, `"${quoted}"`);
  } else await backend.clipboardSetText(`"${quoted}"`).catch(() => {});
}

/** The designer's project sprite options: the project's list, saving as one undo step, and Use in Ask AI. */
function projectSpriteOptions(state: IdeState, o: { askAi?: (name: string) => void }): Pick<SpriteDesignerOptions, 'sprites' | 'save' | 'askAi'> {
  return {
    sprites: () => state.project.sprites ?? {},
    save: (name, look, from) => { if (state.mode === 'design') state.stack.execute(setSpriteCmd(name, look, from)); },
    ...(o.askAi ? { askAi: o.askAi } : {}),
  };
}

/** Project Explorer: opens a project sprite in the designer; OK saves it (the designer does), Use in Ask AI... too. */
export async function editProjectSprite(state: IdeState, backend: Backend, doc: Document, name: string, o: { askAi?: (name: string) => void } = {}): Promise<void> {
  if (state.mode !== 'design' || namedLook(state.project.sprites, name) === undefined) return;
  await editSprite(doc, { backend, name, projectOnly: true, ...projectSpriteOptions(state, o) });
}

// ---------------------------------------------------------------------------------------------------------------
// The string at the code window's cursor

/** The contents of the VB string literal around `offset` in `source` (from, to: offsets of its contents, without the quotes), or null. */
export function stringAt(source: string, offset: number): { from: number; to: number; text: string } | null {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
  const nl = source.indexOf('\n', offset);
  const lineEnd = nl < 0 ? source.length : nl;
  const line = source.slice(lineStart, lineEnd);
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") return null;   // the comment
    if (c !== '"') continue;
    let j = i + 1;
    for (; j < line.length; j++) { if (line[j] === '"') { if (line[j + 1] === '"') j++; else break; } }
    const from = lineStart + i + 1, to = lineStart + j;
    if (offset >= from - 1 && offset <= to + 1) return { from, to, text: source.slice(from, to).replace(/""/g, '"') };
    i = j;
  }
  return null;
}
