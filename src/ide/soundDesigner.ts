// The sound designer: the Property Pages dialog of a SoundFX's Sounds ("(Custom)..." in the Properties window). It lists the named
// sounds ("name|recipe" lines) and edits the selected one with a preset, sliders and the recipe text, kept in step both ways; Play
// renders it (audio/synth.ts) and plays it here, the waveform shows it, Randomize and Mutate make variations, Export WAV writes
// it. "Describe with AI" asks the configured AI for a few recipes (ai/soundPrompt.ts) to listen to and use. OK applies every
// change as one undo step.
import type { Backend } from '../backend/backend';
import type { FileSystemApi } from '../lang/fileio/fsApi';
import { SilentOut, WebAudioOut, type AudioOut, type Voice } from '../audio/output';
import {
  KEYS, mutateSpec, parseRecipe, presetSpec, PRESET_NAMES, PRESETS, randomRecipe, recipePreset, specRecipe, WAVES, type SoundSpec, type Wave,
} from '../audio/recipe';
import { checkSound, isMusic, renderSound } from '../audio/sound';
import { renderSpec, SAMPLE_RATE } from '../audio/synth';
import { encodeWav } from '../audio/wav';
import { loadAiSettings } from '../ai/settings';
import { askSmall } from '../ai/smallRequest';
import { buildSoundRequest, parseSoundReply, repairSoundRequest, SOUND_VARIANTS, type SoundIdea } from '../ai/soundPrompt';
import { messageBox98, showDialog98 } from '../ui98/dialogs';
import { h } from '../ui98/dom';
import type { CustomEditor, CustomEditorEnv } from './imageListEditor';
import './soundDesigner.css';

const VB_OK_EXCL = 48;

/** A slider of the designer: a setting, its range, and whether it moves on a log scale. */
interface SliderDef { key: string; label: string; min: number; max: number; log?: boolean; step?: number }
export const SLIDERS: readonly SliderDef[] = [
  { key: 'pitch', label: 'Pitch', min: 0.25, max: 4, log: true },
  { key: 'length', label: 'Length', min: 0.02, max: 3, log: true },
  { key: 'slide', label: 'Slide', min: -48, max: 48, step: 1 },
  { key: 'attack', label: 'Attack', min: 0, max: 0.5 },
  { key: 'release', label: 'Release', min: 0, max: 2 },
  { key: 'vibrato', label: 'Vibrato', min: 0, max: 12 },
  { key: 'lowpass', label: 'Lowpass', min: 100, max: 20000, log: true },
  { key: 'crush', label: 'Crush', min: 0, max: 1 },
  { key: 'volume', label: 'Volume', min: 0, max: 1 },
];
const TUNE_UNSUPPORTED = new Set(['slide', 'attack', 'release']);
const STEPS = 1000;
const toPos = (d: SliderDef, v: number): number => {
  const t = d.log ? Math.log(v / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min);
  return Math.round(Math.max(0, Math.min(1, t)) * STEPS);
};
const fromPos = (d: SliderDef, pos: number): number => {
  const t = pos / STEPS;
  const v = d.log ? d.min * (d.max / d.min) ** t : d.min + (d.max - d.min) * t;
  return d.step ? Math.round(v / d.step) * d.step : Number(v.toPrecision(3));
};
const fieldOf = (key: string): keyof SoundSpec => (KEYS.find(k => k.key === key)?.field ?? key) as keyof SoundSpec;

/** A slider's value in `spec` (pitch: relative to the preset). */
export function sliderValue(d: SliderDef, spec: SoundSpec, preset: string): number {
  return d.key === 'pitch' ? spec.freq / presetSpec(preset).freq : spec[fieldOf(d.key)] as number;
}

/** `spec` with a slider set to `v`. */
export function withSlider(d: SliderDef, spec: SoundSpec, preset: string, v: number): SoundSpec {
  return d.key === 'pitch' ? { ...spec, freq: presetSpec(preset).freq * v } : { ...spec, [fieldOf(d.key)]: v };
}

interface Item { name: string; recipe: string }

/** The problem with the list when OK is pressed, or null. */
export function listProblem(items: readonly Item[]): string | null {
  const seen = new Set<string>();
  for (const it of items) {
    const n = it.name.trim();
    if (!n) return 'Every sound needs a name.';
    if (/[|:]/.test(n)) return `The name "${n}" cannot contain | or :.`;
    if (seen.has(n.toLowerCase())) return `There are two sounds named "${n}".`;
    seen.add(n.toLowerCase());
    const r = checkSound(it.recipe);
    if (!r.ok) return `${n}: ${r.errors[0]}`;
  }
  return null;
}

/** The sounds of Sounds lines, names as written ("name|recipe"; blank lines and lines without a name or recipe are left out). */
export function itemsOf(lines: readonly string[]): Item[] {
  const out: Item[] = [];
  for (const line of lines) {
    const i = line.indexOf('|');
    const name = i < 0 ? '' : line.slice(0, i).trim(), recipe = i < 0 ? '' : line.slice(i + 1).trim();
    if (name && recipe) out.push({ name, recipe });
  }
  return out;
}

/** A name not used in `items`, from `base` ("sound", "sound2" ...). */
const freeName = (items: readonly Item[], base: string): string => {
  const used = new Set(items.map(i => i.name.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let k = 2; ; k++) if (!used.has(`${base}${k}`.toLowerCase())) return `${base}${k}`;
};

/** The Properties window row of Sounds: "(Custom)..." opens the designer. */
export function soundsEditor(env: CustomEditorEnv): CustomEditor | null {
  if (env.type !== 'SoundFX' || env.def.name !== 'Sounds') return null;
  const open = () => { void editSounds(env); };
  const n = Array.isArray(env.value) ? env.value.filter(l => typeof l === 'string' && l.trim()).length : 0;
  const btn = h('button', { type: 'button', class: 'pw98-btn pw98-wide', title: '(Custom)...' }, '(Custom)...');
  btn.addEventListener('mousedown', e => e.preventDefault());   // the row keeps the focus
  btn.addEventListener('click', open);
  env.cell.replaceChildren(h('span', { class: 'pw98-valtext' }, n ? `(${n} ${n === 1 ? 'sound' : 'sounds'})` : '(None)'), btn);
  return { focus: null, open, close: () => {} };
}

/** Plays sounds in the IDE: Web Audio when there is any, silent otherwise. One sound at a time. */
class Preview {
  private ctx: AudioContext | null = null;
  private out: AudioOut | null = null;
  private voice: Voice | null = null;
  play(samples: Float32Array): void {
    if (!this.out) {
      try {
        const Ctx = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
        if (Ctx) this.ctx = new Ctx();
      } catch { /* no sound */ }
      this.out = this.ctx ? new WebAudioOut(this.ctx) : new SilentOut();
    }
    this.voice?.stop();
    this.voice = this.out.play(samples, { volume: 1, pan: 0, loop: false }, () => { this.voice = null; });
  }
  close(): void {
    this.voice?.stop();
    this.out?.close();
    void this.ctx?.close().catch(() => { /* closed */ });
    this.ctx = null; this.out = null;
  }
}

/** Draws `samples` as a waveform (the loudest point of each column). */
function drawWave(canvas: HTMLCanvasElement, samples: Float32Array | null): void {
  const g = canvas.getContext?.('2d');
  if (!g) return;
  const { width: w, height: hgt } = canvas;
  g.fillStyle = '#000000'; g.fillRect(0, 0, w, hgt);
  g.strokeStyle = '#004000'; g.beginPath(); g.moveTo(0, hgt / 2); g.lineTo(w, hgt / 2); g.stroke();
  if (!samples?.length) return;
  g.strokeStyle = '#00ff00'; g.beginPath();
  const per = samples.length / w;
  for (let x = 0; x < w; x++) {
    let lo = 0, hi = 0;
    for (let i = Math.floor(x * per), end = Math.min(samples.length, Math.floor((x + 1) * per) + 1); i < end; i++) {
      if (samples[i] < lo) lo = samples[i];
      if (samples[i] > hi) hi = samples[i];
    }
    g.moveTo(x + 0.5, hgt / 2 - hi * hgt / 2); g.lineTo(x + 0.5, hgt / 2 - lo * hgt / 2 + 1);
  }
  g.stroke();
}

/** Writes bytes to a file through the backend's file system. */
async function writeFile(backend: Backend, path: string, bytes: Uint8Array): Promise<void> {
  const fs = backend as unknown as FileSystemApi;
  const { id } = await fs.fioOpen(path, 'output', '');
  try { await fs.fioWrite(id, 0, bytes); } finally { await fs.fioClose(id); }
}

export async function editSounds(env: CustomEditorEnv): Promise<void> {
  const { doc, backend } = env;
  const oldLines = Array.isArray(env.value) ? env.value.map(String) : [];
  const items: Item[] = itemsOf(oldLines);
  let sel = items.length ? 0 : -1;
  const preview = new Preview();

  // the list
  const list = h('div', { class: 'sd98-list', tabindex: '0', role: 'listbox', 'aria-label': 'Sounds' });
  const add = h('button', { type: 'button' }, 'Add');
  const remove = h('button', { type: 'button' }, 'Remove');
  const name = h('input', { type: 'text', class: 'sd98-name', 'aria-label': 'Name' });

  // the editor of the selected sound
  const preset = h('select', { 'aria-label': 'Preset' }, ...PRESET_NAMES.map(n => h('option', { value: n, title: PRESETS[n].about }, n)));
  const wave = h('select', { 'aria-label': 'Wave' }, ...WAVES.map(w => h('option', { value: w }, w)));
  const recipe = h('input', { type: 'text', class: 'sd98-recipe', 'aria-label': 'Recipe', spellcheck: false });
  const message = h('div', { class: 'sd98-message', role: 'status' });
  const sliders = SLIDERS.map(d => {
    const input = h('input', { type: 'range', min: '0', max: String(STEPS), step: '1', 'aria-label': d.label });
    const value = h('span', { class: 'sd98-value' });
    return { d, input, value, el: h('label', { class: 'sd98-slider' }, h('span', {}, d.label), input, value) };
  });
  const canvas = h('canvas', { class: 'sd98-wave', width: '300', height: '60' }) as HTMLCanvasElement;
  const play = h('button', { type: 'button', title: 'Play the sound (Space in the list)' }, 'Play');
  const randomize = h('button', { type: 'button', title: 'A random preset with random settings' }, 'Randomize');
  const mutate = h('button', { type: 'button', title: 'Change the settings a little' }, 'Mutate');
  const exportWav = h('button', { type: 'button' }, 'Export WAV...');

  // Describe with AI
  const describe = h('input', { type: 'text', class: 'sd98-describe', placeholder: 'a heavy metal door slamming', 'aria-label': 'Describe the sound' });
  const ask = h('button', { type: 'button' }, 'Ask AI');
  const aiStatus = h('div', { class: 'sd98-ai-status', role: 'status', 'aria-live': 'polite' });
  const ideas = h('div', { class: 'sd98-ideas' });
  let asking: AbortController | null = null;

  const current = (): Item | undefined => items[sel];
  /** The selected sound's spec, or null when its recipe is wrong. */
  const specOf = (): SoundSpec | null => (current() ? parseRecipe(current()!.recipe).spec : null);
  /** The recipe's explicit seed, kept when sliders rewrite it. */
  const seedOf = (text: string): number | undefined => {
    const m = /(?:^|[:,;])\s*seed\s*=\s*(\d+)/i.exec(text);
    return m ? Number(m[1]) : undefined;
  };

  const renderList = () => {
    list.replaceChildren(...items.map((it, i) => h('div', { class: `sd98-item${i === sel ? ' sel' : ''}`, role: 'option', 'aria-selected': String(i === sel),
      onclick: () => { sel = i; show(); }, ondblclick: () => playCurrent() }, it.name || '(no name)')));
  };
  /** Shows the selected sound in every field (`keepText`: the recipe box is being typed in). */
  const show = (keepText = false) => {
    renderList();
    const it = current();
    const music = !!it && isMusic(it.recipe);
    for (const el of [name, recipe, play, exportWav, remove]) (el as HTMLInputElement).disabled = !it;
    for (const el of [preset, wave, randomize, mutate, ...sliders.map(s => s.input)]) (el as HTMLInputElement).disabled = !it || music;   // music: notes only
    if (!it) { name.value = ''; recipe.value = ''; message.textContent = 'Add a sound to start.'; drawWave(canvas, null); return; }
    name.value = it.name;
    if (!keepText) recipe.value = it.recipe;
    if (music) {
      const c = checkSound(it.recipe);
      message.textContent = c.ok ? (c.warnings.join(' ') || 'Music: edit the notes in the recipe box.') : c.errors[0];
      message.classList.toggle('sd98-error', !c.ok);
      drawWave(canvas, c.ok ? renderSound(it.recipe, 8000).samples : null);
      return;
    }
    const r = parseRecipe(it.recipe);
    message.textContent = r.spec ? r.warnings.join(' ') : r.errors[0];
    message.classList.toggle('sd98-error', !r.spec);
    if (!r.spec) return;
    const p = recipePreset(it.recipe) || 'tone';
    preset.value = p;
    wave.value = r.spec.wave;
    for (const s of sliders) {
      s.input.disabled = PRESETS[p].notes !== undefined && TUNE_UNSUPPORTED.has(s.d.key);
      const v = sliderValue(s.d, r.spec, p);
      s.input.value = String(toPos(s.d, v));
      s.value.textContent = String(Number(v.toPrecision(3)));
    }
    drawWave(canvas, renderSound(it.recipe, 8000).samples);
  };
  /** Sets the selected sound's recipe from a spec (the sliders, Wave, Mutate). */
  const setSpec = (spec: SoundSpec) => {
    const it = current();
    if (!it) return;
    it.recipe = specRecipe(preset.value, spec, seedOf(it.recipe));
    show();
  };
  const playCurrent = () => {
    const it = current();
    const s = it ? renderSound(it.recipe, SAMPLE_RATE).samples : null;
    if (s) preview.play(s);
  };

  list.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, Math.min(items.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))); show(); }
    else if (e.key === ' ') { e.preventDefault(); playCurrent(); }
  });
  add.addEventListener('click', () => {
    items.splice(sel + 1, 0, { name: freeName(items, 'sound'), recipe: 'coin' });
    sel++;
    show();
    name.focus(); name.select();
  });
  remove.addEventListener('click', () => { if (sel < 0) return; items.splice(sel, 1); sel = Math.min(sel, items.length - 1); show(); });
  name.addEventListener('input', () => {
    const it = current();
    if (!it) return;
    it.name = name.value.trim();
    const row = list.children[sel];
    if (row) row.textContent = it.name || '(no name)';
  });
  preset.addEventListener('change', () => { const it = current(); if (it) { it.recipe = preset.value; show(); playCurrent(); } });
  wave.addEventListener('change', () => { const s = specOf(); if (s) { setSpec({ ...s, wave: wave.value as Wave }); playCurrent(); } });
  recipe.addEventListener('input', () => { const it = current(); if (it) { it.recipe = recipe.value.trim(); show(true); } });
  for (const s of sliders) {
    s.input.addEventListener('input', () => { const spec = specOf(); if (spec) setSpec(withSlider(s.d, spec, preset.value, fromPos(s.d, Number(s.input.value)))); });
    s.input.addEventListener('change', playCurrent);
  }
  play.addEventListener('click', playCurrent);
  randomize.addEventListener('click', () => { const it = current(); if (it) { it.recipe = randomRecipe(); show(); playCurrent(); } });
  mutate.addEventListener('click', () => { const s = specOf(); if (s) { setSpec(mutateSpec(s)); playCurrent(); } });
  exportWav.addEventListener('click', () => { void (async () => {
    const it = current();
    const samples = it ? renderSound(it.recipe).samples : null;
    if (!it || !samples) return;
    try {
      const path = await backend.showSaveDialog([{ name: 'WAV sound', extensions: ['wav'] }], 'Export WAV', '', `${it.name || 'sound'}.wav`);
      if (!path) return;
      await writeFile(backend, path, encodeWav(samples));
      message.textContent = `Saved ${path}.`;
    } catch (e) { message.textContent = `Could not save the file: ${e instanceof Error ? e.message : String(e)}`; }
  })(); });

  const showIdeas = (found: SoundIdea[]) => {
    ideas.replaceChildren(...found.map(idea => {
      const playIdea = h('button', { type: 'button' }, 'Play');
      const use = h('button', { type: 'button', title: 'Add it to the list' }, 'Use');
      playIdea.addEventListener('click', () => { const s = renderSound(idea.recipe).samples; if (s) preview.play(s); });
      use.addEventListener('click', () => {
        items.splice(sel + 1, 0, { name: freeName(items, idea.name), recipe: idea.recipe });
        sel++;
        show();
      });
      return h('div', { class: 'sd98-idea' }, h('span', { class: 'sd98-idea-name' }, idea.name), h('code', { title: idea.recipe }, idea.recipe), playIdea, use);
    }));
  };
  ask.addEventListener('click', () => { void (async () => {
    if (asking) { asking.abort(); return; }
    const text = describe.value.trim();
    if (!text) { aiStatus.textContent = 'Describe the sound first.'; describe.focus(); return; }
    const settings = await loadAiSettings(backend);
    if (!settings.model.trim()) { aiStatus.textContent = 'Set up the AI server first in Tools > Options > AI.'; return; }
    asking = new AbortController();
    ask.textContent = 'Stop';
    aiStatus.textContent = `Asking ${settings.model}...`;
    ideas.replaceChildren();
    // a small task: little thinking, a small answer (askSmall asks again when the thinking used up the budget)
    const signal = asking.signal;
    const retry = () => { aiStatus.textContent = 'The AI thought too long; asking it to answer at once...'; };
    try {
      const first = buildSoundRequest(text, SOUND_VARIANTS, current()?.name);
      let reply = await askSmall(backend, settings, first, signal, retry);
      let got = parseSoundReply(reply);
      if (!got.sounds.length && got.problems.length) {
        aiStatus.textContent = 'Fixing the answer...';
        reply = await askSmall(backend, settings, repairSoundRequest(first, reply, got.problems), signal, retry);
        got = parseSoundReply(reply);
      }
      showIdeas(got.sounds);
      aiStatus.textContent = got.sounds.length ? `${got.sounds.length} ${got.sounds.length === 1 ? 'idea' : 'ideas'}: Play to listen, Use to add one.` : `No usable sound: ${got.problems[0] ?? 'empty answer'}`;
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      aiStatus.textContent = asking.signal.aborted || m === 'cancelled' ? 'Stopped.' : `The AI request failed: ${m}`;
    } finally { asking = null; ask.textContent = 'Ask AI'; }
  })(); });
  describe.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); ask.click(); } });

  show();
  const content = h('div', { class: 'sd98' },
    h('div', { class: 'sd98-left' }, list, h('div', { class: 'sd98-btns' }, add, remove), h('label', { class: 'sd98-row' }, 'Name:', name)),
    h('div', { class: 'sd98-right' },
      h('div', { class: 'sd98-row' }, h('label', {}, 'Preset: ', preset), h('label', {}, 'Wave: ', wave)),
      h('label', { class: 'sd98-row' }, 'Recipe:', recipe), message,
      h('div', { class: 'sd98-sliders' }, ...sliders.map(s => s.el)),
      canvas,
      h('div', { class: 'sd98-btns' }, play, randomize, mutate, exportWav),
      h('fieldset', { class: 'sd98-ai' }, h('legend', {}, 'Describe with AI'),
        h('div', { class: 'sd98-row' }, describe, ask), aiStatus, ideas)));

  try {
    for (;;) {
      const r = await showDialog98(doc, { title: 'Property Pages - Sounds', content, placeKey: 'soundDesigner', buttons: [
        { label: 'OK', value: 'ok', default: true }, { label: 'Cancel', value: 'cancel', cancel: true }] });
      if (r !== 'ok') return;
      const problem = listProblem(items);
      if (problem) { await messageBox98(doc, { prompt: problem, title: 'VibeBasic', buttons: VB_OK_EXCL }); continue; }
      break;
    }
  } finally {
    (asking as AbortController | null)?.abort();   // a request still running when the dialog closes
    preview.close();
  }
  const lines = items.map(i => `${i.name.trim()}|${i.recipe.trim()}`);
  if (JSON.stringify(lines) !== JSON.stringify(oldLines)) env.apply(lines);
}
