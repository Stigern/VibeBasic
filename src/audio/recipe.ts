// Sound recipes: the one-line text the SoundFX control (VBSOUND.OCX) and the AI use to describe a sound effect, such as
// "coin" or "laser:pitch=1.4,length=0.3". A recipe is a preset name and optional tweaks; parseRecipe turns it into a
// SoundSpec that synth.ts renders. The parser is strict about names (an unknown preset or key is an error that names the
// closest valid one) and forgiving about numbers (units such as "300ms" or "2x" are understood, out-of-range values are
// clamped with a warning), because the text is often written by a small local model.

export type Wave = 'square' | 'saw' | 'triangle' | 'sine' | 'noise';
export const WAVES: readonly Wave[] = ['square', 'saw', 'triangle', 'sine', 'noise'];

/** Everything the synthesizer needs; every field always has a value. Times are seconds, pitches semitones unless named Hz. */
export interface SoundSpec {
  wave: Wave;
  /** Start frequency in Hz. */
  freq: number;
  /** Seconds of one pass (the whole sound is length * repeat). */
  length: number;
  /** Pitch change over one pass, in semitones (+ up, - down). */
  slide: number;
  attack: number;
  decay: number;
  /** The level the decay falls to, 0 to 1. */
  sustain: number;
  release: number;
  /** Vibrato depth in semitones, and its speed in Hz. */
  vibrato: number;
  vibratoRate: number;
  /** A jump in semitones at the fraction arpAt of the pass (a coin's "ding-ding"). */
  arp: number;
  arpAt: number;
  /** Semitone offsets played one after another, evenly over the pass (a jingle); empty for none. Replaces arp. */
  steps: number[];
  /** Pulse width of the square wave. */
  duty: number;
  /** Filter cut-offs in Hz: 20000 lowpass and 20 highpass are off. */
  lowpass: number;
  highpass: number;
  /** Bit-crush: 0 off, 1 very crunchy. */
  crush: number;
  repeat: number;
  volume: number;
  /** Seed of the noise wave. */
  seed: number;
}

type NumKey = Exclude<keyof SoundSpec, 'wave' | 'steps'>;
type Unit = 'time' | 'hz' | 'factor' | 'plain';

/** The tweaks a recipe can have: the key as written, what it sets, its range and its unit. */
interface KeyDef { key: string; field: NumKey | 'wave' | 'steps' | 'pitch'; min: number; max: number; unit: Unit; help: string; int?: boolean }

export const KEYS: readonly KeyDef[] = [
  { key: 'pitch', field: 'pitch', min: 0.25, max: 4, unit: 'factor', help: 'multiply the preset\'s pitch' },
  { key: 'freq', field: 'freq', min: 20, max: 8000, unit: 'hz', help: 'start frequency in Hz' },
  { key: 'length', field: 'length', min: 0.02, max: 3, unit: 'time', help: 'seconds' },
  { key: 'slide', field: 'slide', min: -48, max: 48, unit: 'plain', help: 'pitch slide in semitones (+ up, - down)' },
  { key: 'wave', field: 'wave', min: 0, max: 0, unit: 'plain', help: WAVES.join(', ') },
  { key: 'attack', field: 'attack', min: 0, max: 2, unit: 'time', help: 'seconds to full volume' },
  { key: 'decay', field: 'decay', min: 0, max: 2, unit: 'time', help: 'seconds to fall to the sustain level' },
  { key: 'sustain', field: 'sustain', min: 0, max: 1, unit: 'plain', help: 'level after the decay, 0 to 1' },
  { key: 'release', field: 'release', min: 0, max: 2, unit: 'time', help: 'seconds of fade at the end' },
  { key: 'vibrato', field: 'vibrato', min: 0, max: 12, unit: 'plain', help: 'vibrato depth in semitones' },
  { key: 'vibratorate', field: 'vibratoRate', min: 0.5, max: 40, unit: 'hz', help: 'vibrato speed in Hz' },
  { key: 'arp', field: 'arp', min: -24, max: 24, unit: 'plain', help: 'jump in semitones during the sound' },
  { key: 'arpat', field: 'arpAt', min: 0, max: 1, unit: 'plain', help: 'when the jump comes, 0 to 1' },
  { key: 'steps', field: 'steps', min: -36, max: 36, unit: 'plain', help: 'notes in semitones, such as 0/4/7/12' },
  { key: 'duty', field: 'duty', min: 0.05, max: 0.95, unit: 'plain', help: 'square pulse width' },
  { key: 'lowpass', field: 'lowpass', min: 20, max: 20000, unit: 'hz', help: 'cut highs above this Hz' },
  { key: 'highpass', field: 'highpass', min: 20, max: 20000, unit: 'hz', help: 'cut lows below this Hz' },
  { key: 'crush', field: 'crush', min: 0, max: 1, unit: 'plain', help: 'bit-crush, 0 to 1' },
  { key: 'repeat', field: 'repeat', min: 1, max: 16, unit: 'plain', help: 'play it this many times', int: true },
  { key: 'volume', field: 'volume', min: 0, max: 1, unit: 'plain', help: '0 to 1' },
  { key: 'seed', field: 'seed', min: 0, max: 2 ** 31 - 1, unit: 'plain', help: 'noise seed', int: true },
];

/** Other spellings a model may use for a key or a wave. */
const KEY_ALIASES: Record<string, string> = {
  len: 'length', duration: 'length', time: 'length', vol: 'volume', gain: 'volume', waveform: 'wave', type: 'wave', shape: 'wave',
  frequency: 'freq', hz: 'freq', notes: 'steps', sweep: 'slide', bend: 'slide', vibratospeed: 'vibratorate', rate: 'vibratorate',
  repeats: 'repeat', times: 'repeat', pulse: 'duty', cutoff: 'lowpass', lpf: 'lowpass', hpf: 'highpass',
};
const WAVE_ALIASES: Record<string, Wave> = {
  pulse: 'square', sq: 'square', sawtooth: 'saw', tri: 'triangle', sin: 'sine', white: 'noise', whitenoise: 'noise',
};

const BASE: SoundSpec = {
  wave: 'square', freq: 440, length: 0.2, slide: 0, attack: 0.005, decay: 0, sustain: 1, release: 0.05,
  vibrato: 0, vibratoRate: 6, arp: 0, arpAt: 0.5, steps: [], duty: 0.5, lowpass: 20000, highpass: 20,
  crush: 0, repeat: 1, volume: 0.8, seed: 0,
};

/** The presets: a starting point each, described for the AI and the sound designer. */
/** A preset; `notes` makes it a tune (notes.ts) whose length is `spec.length`: pitch, length, wave, volume, repeat, vibrato,
 *  duty and the filters of a recipe apply to it. */
export const PRESETS: Readonly<Record<string, { about: string; spec: Partial<SoundSpec>; notes?: string }>> = {
  coin: { about: 'a coin or point: a quick bright ding-ding', spec: { freq: 988, length: 0.3, arp: 5, arpAt: 0.2, release: 0.22 } },
  pickup: { about: 'picking up an item', spec: { freq: 660, length: 0.16, arp: 12, arpAt: 0.35, release: 0.1, duty: 0.4 } },
  jump: { about: 'a jump: a rising blip', spec: { freq: 300, slide: 12, length: 0.25, duty: 0.25, release: 0.12 } },
  laser: { about: 'a laser or zap: a falling buzz', spec: { wave: 'saw', freq: 1400, slide: -30, length: 0.22, release: 0.15, lowpass: 6000 } },
  shoot: { about: 'a gunshot or shot', spec: { wave: 'noise', freq: 1800, slide: -18, length: 0.18, release: 0.14 } },
  explosion: { about: 'an explosion or crash', spec: { wave: 'noise', freq: 220, slide: -24, length: 0.8, attack: 0.002, decay: 0.1, sustain: 0.6, release: 0.6, lowpass: 3000 } },
  hit: { about: 'a hit or punch', spec: { wave: 'noise', freq: 900, slide: -12, length: 0.12, release: 0.1 } },
  hurt: { about: 'the player is hurt', spec: { freq: 400, slide: -14, length: 0.3, duty: 0.3, vibrato: 1.5, vibratoRate: 25, release: 0.2 } },
  powerup: { about: 'a power-up: a quick rising run', spec: { freq: 330, steps: [0, 4, 7, 12, 16, 19, 24], length: 0.5, release: 0.1, duty: 0.4 } },
  powerdown: { about: 'losing a power-up: a falling run', spec: { freq: 330, steps: [24, 19, 16, 12, 7, 4, 0], length: 0.5, release: 0.15, duty: 0.4 } },
  blip: { about: 'a short neutral beep (menu move, text)', spec: { freq: 880, length: 0.06, release: 0.03 } },
  click: { about: 'a button click', spec: { freq: 1800, length: 0.02, release: 0.015, highpass: 500 } },
  select: { about: 'choosing something in a menu', spec: { wave: 'triangle', freq: 660, length: 0.12, arp: 7, release: 0.06 } },
  step: { about: 'a footstep', spec: { wave: 'noise', freq: 600, length: 0.05, release: 0.04, lowpass: 1500 } },
  bounce: { about: 'a ball bouncing', spec: { wave: 'triangle', freq: 180, slide: 14, length: 0.18, release: 0.12 } },
  alarm: { about: 'an alarm or warning: two tones, repeated', spec: { freq: 880, length: 0.25, arp: -5, arpAt: 0.5, release: 0.02, repeat: 4, volume: 0.6 } },
  win: { about: 'winning or a level done: a happy rising tune', spec: { freq: 523, length: 1.2, release: 0.2, duty: 0.4 }, notes: 'T150 O5 L16 CEG >C8 <G >C4.' },
  lose: { about: 'game over: a sad falling tune', spec: { wave: 'triangle', freq: 392, length: 1.75, vibrato: 0.3, vibratoRate: 5, release: 0.4 }, notes: 'T120 O4 L8 G F# F E2' },
  tone: { about: 'a plain tone to shape yourself (with freq, wave, length)', spec: { wave: 'sine', freq: 440, length: 0.3, release: 0.08 } },
};

export const PRESET_NAMES: readonly string[] = Object.keys(PRESETS);

/**
 * Words a small model writes for a preset without reading the list ("gameover", "score", "explode"), each to its preset. Matched
 * without case, spaces, _ or -, and a plural s ("game_over", "Coins"). A name in a SoundFX's Sounds always wins over these.
 */
export const PRESET_ALIASES: Readonly<Record<string, string>> = Object.fromEntries(Object.entries({
  coin: 'score point money gem gold collect ding reward star',
  pickup: 'item grab get loot key',
  jump: 'hop leap jumping',
  laser: 'zap blaster beam pew raygun',
  shoot: 'fire shot gun gunshot bullet',
  explosion: 'explode boom bang blast crash destroy bomb',
  hit: 'punch impact smack thud kick knock',
  hurt: 'ouch damage pain injured ow',
  powerup: 'levelup upgrade bonus power heal health',
  powerdown: 'leveldown downgrade weaken shrink',
  blip: 'beep tick text talk',
  click: 'button tap press',
  select: 'menu choose confirm ok',
  step: 'walk footstep run',
  bounce: 'boing spring bump ball',
  alarm: 'warning siren danger alert error buzzer',
  win: 'victory success complete levelcomplete finish winner yay',
  lose: 'gameover fail failure defeat death die dead lost loser',
}).flatMap(([preset, words]) => words.split(' ').map(w => [w, preset])));

/** The preset closest to a misspelt word, through its name or an alias ("expode" is near "explode": explosion), or null. */
export function closestPreset(word: string): string | null {
  const c = closest(String(word ?? '').trim().toLowerCase(), [...PRESET_NAMES, ...Object.keys(PRESET_ALIASES)]);
  return c === null ? null : PRESETS[c] ? c : PRESET_ALIASES[c];
}

/** The preset a word names, itself or by an alias ("Game Over" is lose); '' when it names none. */
export function presetOf(word: string): string {
  const w = String(word ?? '').trim().toLowerCase();
  if (PRESETS[w]) return w;
  const k = w.replace(/[\s_-]+/g, '');
  for (const c of k.endsWith('s') && k.length > 3 ? [k, k.slice(0, -1)] : [k]) {
    if (PRESETS[c]) return c;
    if (PRESET_ALIASES[c]) return PRESET_ALIASES[c];
  }
  return '';
}

/** The longest sound a recipe may make, all repeats together. */
export const MAX_TOTAL_SECONDS = 6;

export interface ParsedRecipe {
  /** The sound, or null when there is an error. */
  spec: SoundSpec | null;
  errors: string[];
  /** Things that were fixed up (a number clamped into its range). */
  warnings: string[];
}

/** An error in a recipe; `message` names the fix. */
export class RecipeError extends Error {}

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = t;
    }
  }
  return row[b.length];
}

/** The closest of `names` to `word` (a few letters off at most, or one starts with the other), or null. */
export function closest(word: string, names: readonly string[]): string | null {
  let best: string | null = null, bestD = Infinity;
  for (const n of names) {
    const d = n.startsWith(word) || word.startsWith(n) ? Math.abs(n.length - word.length) * 0.5 : editDistance(word, n);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best !== null && bestD <= Math.max(2, Math.floor(word.length / 3)) ? best : null;
}

const didYouMean = (word: string, names: readonly string[]): string => {
  const c = closest(word, names);
  return c ? ` Did you mean "${c}"?` : '';
};

/** A number in a tweak, with the units its kind allows ("300ms", "0.3s", "2kHz", "1.5x"); NaN when it is not one. */
function numberOf(text: string, unit: Unit): number {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*([a-z%]*)$/i.exec(text.trim());
  if (!m) return NaN;
  const n = Number(m[1]);
  const u = m[2].toLowerCase();
  if (!u) return n;
  if (unit === 'time' && u === 'ms') return n / 1000;
  if (unit === 'time' && (u === 's' || u === 'sec')) return n;
  if (unit === 'hz' && u === 'hz') return n;
  if (unit === 'hz' && u === 'khz') return n * 1000;
  if (unit === 'factor' && u === 'x') return n;
  if (unit === 'plain' && u === 'st') return n;   // semitones
  return NaN;
}

const example = (k: KeyDef): string =>
  k.field === 'steps' ? 'steps=0/4/7/12' : k.field === 'wave' ? 'wave=square' : `${k.key}=${k.unit === 'time' ? 0.3 : k.unit === 'hz' ? Math.round(Math.max(k.min, Math.min(k.max, 880))) : +((k.min + k.max) / 2).toFixed(2)}`;

/** A stable 31-bit hash of a text: the default noise seed, so the same recipe always sounds the same. */
export function hashText(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) & 0x7fffffff;
}

/** The same preset and settings are used when validating, editing and playing a recipe. */
function recipeParts(src: string): { presetWord: string; rest: string; shorthand?: string } {
  const colon = src.indexOf(':');
  if (colon >= 0) return { presetWord: src.slice(0, colon).trim().toLowerCase(), rest: src.slice(colon + 1) };
  // "powerdown,length=0.4": a comma where the colon goes (live qwen); read as "powerdown:length=0.4", with a warning
  const comma = /^([^,;=\s]+)\s*[,;]\s*(?=[a-z][\w\s-]*=)/i.exec(src);
  if (comma && PRESETS[presetOf(comma[1].toLowerCase())]) {
    return { presetWord: comma[1].toLowerCase(), rest: src.slice(comma[0].length), shorthand: comma[1] };
  }
  return { presetWord: src.toLowerCase(), rest: '' };
}

/** Reads a recipe ("coin", "laser:pitch=1.4,length=0.3", "tone:freq=440,wave=sine"). Never throws. */
export function parseRecipe(text: string): ParsedRecipe {
  const errors: string[] = [], warnings: string[] = [];
  const src = String(text ?? '').trim();
  if (!src) return { spec: null, errors: ['The sound recipe is empty. Start with a preset, such as "coin".'], warnings };
  const { presetWord, rest, shorthand } = recipeParts(src);
  if (shorthand) warnings.push(`A colon goes after the preset: "${shorthand}:${rest}" (read as that).`);
  const preset = PRESETS[presetOf(presetWord)];
  if (!preset) {
    const near = closestPreset(presetWord);
    const hint = presetWord.includes('=') ? ' A recipe starts with a preset and a colon, such as "tone:freq=440".' : near ? ` Did you mean "${near}"?` : '';
    errors.push(`Unknown sound preset "${presetWord}".${hint || ` Presets: ${PRESET_NAMES.join(', ')}.`}`);
    return { spec: null, errors, warnings };
  }
  const spec: SoundSpec = { ...BASE, ...preset.spec, steps: [...(preset.spec.steps ?? [])] };
  let pitch = 1, seedSet = false;
  const keyNames = KEYS.map(k => k.key);
  for (const raw of rest.split(/[,;]/)) {
    const item = raw.trim();
    if (!item) continue;
    const eq = item.indexOf('=');
    if (eq < 0) { errors.push(`"${item}" needs a value, such as "${item.toLowerCase()}=1".`); continue; }
    let key = item.slice(0, eq).trim().toLowerCase().replace(/[\s_-]/g, '');
    key = KEY_ALIASES[key] ?? key;
    const value = item.slice(eq + 1).trim();
    const def = KEYS.find(k => k.key === key);
    if (!def) { errors.push(`Unknown sound setting "${item.slice(0, eq).trim()}".${didYouMean(key, keyNames) || ` Settings: ${keyNames.join(', ')}.`}`); continue; }
    if (def.field === 'wave') {
      const w = value.toLowerCase().replace(/\s/g, '');
      const wave = (WAVES as readonly string[]).includes(w) ? w as Wave : WAVE_ALIASES[w];
      if (!wave) { errors.push(`Unknown wave "${value}".${didYouMean(w, WAVES) || ''} Waves: ${WAVES.join(', ')}.`); continue; }
      spec.wave = wave;
      continue;
    }
    if (def.field === 'steps') {
      const parts = value.split(/[\s/|]+/).filter(Boolean);
      const nums = parts.map(p => numberOf(p, 'plain'));
      if (!parts.length || nums.some(n => !Number.isFinite(n))) { errors.push(`steps needs semitone numbers separated by /, such as steps=0/4/7/12 (got "${value}").`); continue; }
      if (nums.length > 32) { warnings.push('steps has more than 32 notes; the rest were left out.'); nums.length = 32; }
      spec.steps = nums.map(n => Math.max(def.min, Math.min(def.max, Math.round(n))));
      continue;
    }
    let n = numberOf(value, def.unit);
    if (!Number.isFinite(n)) { errors.push(`${def.key} needs a number (${def.help}), such as ${example(def)} (got "${value}").`); continue; }
    if (def.int) n = Math.round(n);
    if (n < def.min || n > def.max) {
      const c = Math.max(def.min, Math.min(def.max, n));
      warnings.push(`${def.key}=${value} is outside ${def.min} to ${def.max}; ${c} was used.`);
      n = c;
    }
    if (def.field === 'pitch') pitch = n;
    else { spec[def.field] = n; if (def.field === 'seed') seedSet = true; }
  }
  if (errors.length) return { spec: null, errors, warnings };
  spec.freq = Math.max(20, Math.min(12000, spec.freq * pitch));
  if (spec.length * spec.repeat > MAX_TOTAL_SECONDS) {
    const r = Math.max(1, Math.floor(MAX_TOTAL_SECONDS / spec.length));
    warnings.push(`The sound would be longer than ${MAX_TOTAL_SECONDS} seconds; repeat=${r} was used.`);
    spec.repeat = r;
  }
  if (!seedSet) spec.seed = hashText((shorthand ? `${presetWord}:${rest}` : src).toLowerCase().replace(/\s/g, ''));
  return { spec, errors, warnings };
}

/** The sound of a recipe; throws a RecipeError naming the first problem. */
export function recipeSpec(text: string): SoundSpec {
  const r = parseRecipe(text);
  if (!r.spec) throw new RecipeError(r.errors[0]);
  return r.spec;
}

// ---------------------------------------------------------------------------------------------------------------
// Writing recipes (the sound designer): a preset and the settings that differ from it, in the shortest form.

/** The full sound of a preset with no tweaks. */
export function presetSpec(preset: string): SoundSpec {
  const p = PRESETS[preset.toLowerCase()] ?? PRESETS.tone;
  return { ...BASE, ...p.spec, steps: [...(p.spec.steps ?? [])] };
}

/** The preset a recipe starts with ('' when it has none that is known). */
export const recipePreset = (text: string): string => {
  return presetOf(recipeParts(String(text ?? '').trim()).presetWord);
};

/** A number written short: at most 3 significant digits, no trailing zeros. */
const short = (n: number): string => String(Number(n.toPrecision(3)));

/** The recipe of `spec` written as `preset` plus the settings that differ from it (frequency as pitch); `seed` is kept when given. */
export function specRecipe(preset: string, spec: SoundSpec, seed?: number): string {
  const base = presetSpec(preset);
  const parts: string[] = [];
  const ratio = spec.freq / base.freq;
  if (Math.abs(ratio - 1) > 0.005) parts.push(ratio >= 0.25 && ratio <= 4 ? `pitch=${short(ratio)}` : `freq=${short(spec.freq)}`);
  if (spec.wave !== base.wave) parts.push(`wave=${spec.wave}`);
  if (spec.steps.join('/') !== base.steps.join('/')) parts.push(`steps=${spec.steps.length ? spec.steps.join('/') : '0'}`);
  for (const k of KEYS) {
    const f = k.field;
    if (f === 'pitch' || f === 'freq' || f === 'wave' || f === 'steps' || f === 'seed') continue;
    if (Math.abs(spec[f] - base[f]) > 1e-6) parts.push(`${k.key}=${short(spec[f])}`);
  }
  if (seed !== undefined) parts.push(`seed=${seed}`);
  return parts.length ? `${preset}:${parts.join(',')}` : preset;
}

const clampKey = (key: string, v: number): number => {
  const k = KEYS.find(x => x.key === key)!;
  return Math.max(k.min, Math.min(k.max, v));
};

/** A variation of `spec`: pitch, length and slide moved a little (`amount` 0 to 1), now and then another wave. */
export function mutateSpec(spec: SoundSpec, random: () => number = Math.random, amount = 0.25): SoundSpec {
  const r = (scale: number) => (random() * 2 - 1) * scale * amount;
  const out: SoundSpec = { ...spec, steps: [...spec.steps] };
  out.freq = Math.max(20, Math.min(8000, spec.freq * 2 ** r(1)));
  out.length = clampKey('length', spec.length * 2 ** r(0.8));
  out.slide = clampKey('slide', Math.round(spec.slide + r(12)));
  if (spec.vibrato) out.vibrato = clampKey('vibrato', spec.vibrato * 2 ** r(1));
  if (spec.lowpass < 20000) out.lowpass = clampKey('lowpass', spec.lowpass * 2 ** r(1.5));
  if (spec.wave !== 'noise' && random() < 0.15 * amount * 4) out.wave = (['square', 'saw', 'triangle', 'sine'] as Wave[])[Math.floor(random() * 4)];
  return out;
}

/** A random preset with a strong variation: what Randomize makes. */
export function randomRecipe(random: () => number = Math.random): string {
  const preset = PRESET_NAMES[Math.floor(random() * PRESET_NAMES.length)];
  return specRecipe(preset, mutateSpec(presetSpec(preset), random, 0.6));
}
