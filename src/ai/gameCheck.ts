// Checks of the GameView and Game3DView code in an AI answer, for the mistakes small local models made in the live game tasks. Each
// would be a run-time error or a game that silently shows nothing, so it goes back to the model as a problem instead:
// - ScreenWidth / ScreenHeight in twips (the form description's Width=9600 copied into the game's pixels; GameView);
// - a look literal that would quietly show as text ("triangle:20:red", "circle:big:red"), or a 3D shape or model that does not
//   exist ("hexagon:2:red", "model:dragon", with the closest model);
// - a Sprite or Object3D property that does not exist and is never assigned (s.Position, o.Rotation), with the closest real one;
// - a Sprite or Object3D variable that is used but never Set (no AddSprite / AddObject in Form_Load: error 91 in the first Tick);
// - the camera added to a mouse position, which is already in the world (cameraCheck.ts; GameView).
// Looks and names made at run time (variables, concatenations) are not checked.
import { isTerrainLook, parseTerrain } from '../model/terrain3d';
import { closest } from '../audio/recipe';
import { cameraMouseProblems } from './cameraCheck';
import { gameScreen, lookProblem } from '../model/game';
import { shapeProblem } from '../model/game3d';
import { GEN_NAMES } from '../model/generate3d';
import { LIBRARY_NAMES } from '../model/library3d';
import { isGenLook, isModelLook, isModelName, MODEL_NAMES, MODEL_PART_HELP, parseModel, parseModelParts, type CustomModels, type Def } from '../model/models3d';
import { lookName, namedLook, unknownSpriteText } from '../sprite/library';
import { twipsToPx } from '../model/twips';
import { isTextureName, TEXTURE_NAMES } from '../model/textures3d';
import type { ControlDef, FormDef } from '../model/types';
import { codeLines } from './soundCheck';

/** A ScreenWidth or ScreenHeight above this is twips by mistake (the largest common game screens are 1920 x 1080). */
export const MAX_SCREEN_PX = 4000;

/** The Sprite members as the notes spell them (the run time knows them in lower case: SPRITE_PROPS, SPRITE_METHODS; a test keeps them equal). */
export const SPRITE_MEMBERS = [
  'Name', 'Tag', 'Value', 'X', 'Y', 'VX', 'VY', 'AX', 'AY', 'Speed', 'Direction', 'Angle', 'Spin', 'Scale', 'Alpha', 'Visible', 'FlipX', 'FlipY', 'Fixed', 'Layer',
  'Width', 'Height', 'Left', 'Top', 'Right', 'Bottom', 'Color', 'Text', 'Size', 'Frame', 'FrameCount', 'Removed', 'Moving', 'Solid', 'OnGround',
  'Remove', 'MoveTo', 'Stop', 'PointTo', 'Animate', 'DistanceTo', 'AngleTo', 'Overlaps', 'Touching', 'SetFrames', 'BringToFront', 'SendToBack',
];
/** The Object3D members as the notes spell them (OBJECT3D_PROPS, OBJECT3D_METHODS; a test keeps them equal). */
export const OBJECT3D_MEMBERS = [
  'Name', 'Tag', 'Value', 'X', 'Y', 'Z', 'VX', 'VY', 'VZ', 'AX', 'AY', 'AZ', 'Speed', 'Yaw', 'Pitch', 'Roll', 'Spin', 'Scale', 'Alpha', 'Blend', 'Visible', 'Glow', 'FlipX',
  'Width', 'Height', 'Depth', 'Bottom', 'Top', 'Color', 'Texture', 'TextureSize', 'Shape', 'Frame', 'FrameCount', 'Parent', 'Removed', 'Moving', 'Solid', 'OnGround',
  'Remove', 'MoveTo', 'Stop', 'PointTo', 'Turn', 'Move', 'Strafe', 'DistanceTo', 'Overlaps', 'Touching', 'Animate',
];

/** What the check needs to know of a game control: its type, its object type and members, how objects are made and listed. */
interface GameKind { control: string; object: string; members: Map<string, string>; add: string; list: string;
  /** `custom`: the program's own models (DefineModel); null when the code makes one under a name only known when it runs. */
  lookProblem: (look: string, custom: CustomModels | null) => string | null; example: (name: string, game: string) => string }

/** A 3D look's problem: a shape (shapeProblem) or a model, with the closest model name when it is a slip ("model:soldiers"). */
function look3dProblem(look: string, custom: CustomModels | null): string | null {
  if (isTerrainLook(look)) { const t = parseTerrain(look, () => 0); return typeof t === 'string' ? t : null; }
  if (!isModelLook(look)) return shapeProblem(look);
  const name = (look.split(':')[1] ?? '').trim().toLowerCase();
  if (isGenLook(look)) {   // a generator: its name, kinds and settings (any seed)
    const m = parseModel(look);
    if (typeof m !== 'string') return null;
    const gens = [...GEN_NAMES, ...LIBRARY_NAMES];
    const near = name && !gens.includes(name) ? closest(name, gens) : null;
    return near ? `"${look.trim()}" is not a generator. Did you mean "gen:${near}"?` : m;
  }
  if (!custom && !MODEL_NAMES.includes(name)) return null;   // it may be one the program defines under a computed name
  const m = parseModel(look, custom ?? undefined);
  if (typeof m !== 'string') return null;
  const names = [...MODEL_NAMES, ...LIBRARY_NAMES, ...(custom?.keys() ?? [])];
  const near = name && !names.includes(name) ? closest(name, names) : null;
  return near ? `"${look.trim()}" is not a model. Did you mean "model:${near}"?` : m;
}

/** A Texture value's problem: null for a texture word ("bricks:gray"), a sprite, a project sprite (@name), a picture file or "". */
export function textureProblem(spec: string): string | null {
  const s = spec.trim();
  if (!s || s.startsWith('@') || isTextureName(s) || /^sprite:/i.test(s) || /\.(png|gif|jpe?g|bmp|webp|svg)$/i.test(s)) return null;
  const near = closest(s.split(':')[0].toLowerCase(), [...TEXTURE_NAMES]);
  return `"${s}" is not a texture${near ? `. Did you mean "${near}"?` : '.'} The textures are ${TEXTURE_NAMES.map(n => `"${n}"`).join(', ')} (a colour after a colon tints one, such as "bricks:gray"), "sprite:..." or a picture file.`;
}

/** Lines joined where they go on with " _" (a long DefineModel), each with the number of the first. */
function logicalLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  let cur: string | null = null;
  for (const line of lines) {
    const go = /(^|\s)_\s*$/.test(line);
    const text = go ? line.replace(/_\s*$/, ' ') : line;
    cur = cur === null ? text : cur + text;
    if (!go) { out.push(cur); cur = null; }
  }
  if (cur !== null) out.push(cur);
  return out;
}

/** A model that is defined but whose parts are not all literals: it counts as known, and is not checked. */
const UNCHECKED: Def = { main: '#a0a0a0', second: '#606060', parts: [{ kind: 0, w: 1, h: 1, d: 1, x: 0, y: 0.5, z: 0, yaw: 0, pitch: 0, roll: 0, color: 'main' }] };

/**
 * The models the code of `games` defines (DefineModel with a literal name), and their problems as `report` gets them (from the lines
 * of `mine` only). Null when a name is not a literal: any model name may then be one.
 */
function definedModels(games: ReadonlyMap<string, ControlDef>, all: readonly string[], mine: readonly string[], report: (m: string) => void): Map<string, Def> | null {
  const DEFINE = /\b([A-Za-z]\w*)\s*\.\s*DefineModel\b/gi;
  const out = new Map<string, Def>();
  let computed = false;
  const scan = (lines: readonly string[], check: boolean) => {
    for (const line of logicalLines(lines)) for (const m of line.matchAll(DEFINE)) {
      if (!games.has(m[1].toLowerCase())) continue;
      const args = callArgs(line.slice(m.index! + m[0].length));
      const name = literal(args[0]);
      if (name === null) { computed = true; continue; }
      const where = `${m[1]}.DefineModel "${name}"`;
      if (!isModelName(name)) { if (check) report(`${where}: a model name is a letter, then letters, digits and _ (no spaces or colons).`); continue; }
      const parts = args.slice(1).map(literal);
      if (!parts.length) { if (check) report(`${where}: give the parts after the name, such as ${m[1]}.DefineModel "${name}", "box 2 1 2 0 0 0 main", "cone 1 1 1 0 1 0 second". ${MODEL_PART_HELP}`); continue; }
      if (parts.some(t => t === null)) { out.set(name.toLowerCase(), UNCHECKED); continue; }
      const def = parseModelParts(parts as string[]);
      if (typeof def === 'string') { if (check) report(`${where}: ${def}`); out.set(name.toLowerCase(), UNCHECKED); }
      else out.set(name.toLowerCase(), def);
    }
  };
  scan(all, false);
  scan(mine, true);
  return computed ? null : out;
}

const KINDS: readonly GameKind[] = [
  { control: 'GameView', object: 'Sprite', members: new Map(SPRITE_MEMBERS.map(m => [m.toLowerCase(), m])), add: 'AddSprite', list: 'Sprites', lookProblem,
    example: (name, game) => `Set ${name} = ${game}.AddSprite("${name}", "box:32:white", 100, 100)` },
  { control: 'Game3DView', object: 'Object3D', members: new Map(OBJECT3D_MEMBERS.map(m => [m.toLowerCase(), m])), add: 'AddObject', list: 'Objects', lookProblem: look3dProblem,
    example: (name, game) => `Set ${name} = ${game}.AddObject("${name}", "cube:1:red", 0, 0.5, 0)` },
];

/** The arguments of a call written after its name: `("a", "b, c", f(1, 2))` or ` "a", x` -> ['"a"', '"b, c"', 'f(1, 2)']. */
function callArgs(rest: string): string[] {
  let s = rest.trim();
  const paren = s.startsWith('(');
  if (paren) s = s.slice(1);
  const out: string[] = [];
  let depth = 0, inStr = false, cur = '';
  for (const ch of s) {
    if (inStr) { cur += ch; if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; cur += ch; continue; }
    if (ch === '(') depth++;
    if (ch === ')') { if (depth === 0) { if (paren) break; } else depth--; }
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
    if (ch === ':' && depth === 0 && !paren) break;   // the next statement on the line
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** A plain string literal ("abc", "a""b") as its text; null for anything else (a variable, a concatenation). */
function literal(arg: string | undefined): string | null {
  const m = /^"((?:[^"]|"")*)"$/.exec((arg ?? '').trim());
  return m ? m[1].replace(/""/g, '"') : null;
}

const screenPx = (c: ControlDef): [number, number] =>
  gameScreen(0, 0, twipsToPx(Number(c.props.Width) || 0), twipsToPx(Number(c.props.Height) || 0)).map(Math.round) as [number, number];

const twipsHint = (c: ControlDef): string => {
  const [w, h] = screenPx(c);
  return `the game is in pixels, not twips (${c.name} shows ${w} x ${h} px). Use pixels such as 800 x 600, or leave ScreenWidth and ScreenHeight at 0 for ${w} x ${h}.`;
};

/**
 * The problems of the GameView and Game3DView code of `form` (null: a module) in `code`; `allCode` (default `code`) is where
 * declarations, assignments and Set statements are looked for, so that the rest of the file counts. `named`: the project's
 * sprites, so that a look "@name" the project has no sprite by is a problem.
 */
export function gameProblems(form: FormDef | null, code: string, allCode = code, named?: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const report = (m: string) => { if (!seen.has(m)) { seen.add(m); out.push(m); } };
  for (const kind of KINDS) {
    const games = new Map((form?.controls ?? []).filter(c => c.type === kind.control).map(c => [c.name.toLowerCase(), c]));
    if (games.size) kindProblems(kind, games, code, allCode, named, report);
  }
  return out;
}

function kindProblems(kind: GameKind, games: ReadonlyMap<string, ControlDef>, code: string, allCode: string, named: Readonly<Record<string, string>> | undefined,
  report: (m: string) => void): void {
  const KNOWN = kind.members;
  const is2d = kind.control === 'GameView';

  // ScreenWidth / ScreenHeight in twips: as set in the form (form mode) ...
  if (is2d) for (const c of games.values()) {
    for (const k of ['ScreenWidth', 'ScreenHeight']) {
      const n = Number(c.props[k]) || 0;
      if (n > MAX_SCREEN_PX) report(`${c.name}.${k} = ${n}: ${twipsHint(c)}`);
    }
  }

  const all = codeLines(allCode), mine = codeLines(code);
  // the Sprite variables: declared As Sprite (Dim, Private, Public, Static, Global; parameters are set by the caller), and For Each loop variables
  const declared = new Set<string>(), sprites = new Set<string>(), setNames = new Set<string>(), assigned = new Set<string>();
  const DECL = /^\s*(?:Dim|Private|Public|Static|Global)\b(.*)$/i;
  const AS_SPRITE = new RegExp(`\\b([A-Za-z]\\w*)\\s*(?:\\(\\s*\\))?\\s+As\\s+(?:New\\s+)?${kind.object}\\b`, 'gi');
  const PARAM = new RegExp(`\\b([A-Za-z]\\w*)\\s+As\\s+${kind.object}\\b`, 'gi');
  const EACH = new RegExp(`\\bFor\\s+Each\\s+([A-Za-z]\\w*)\\s+In\\s+([A-Za-z]\\w*)\\s*\\.\\s*${kind.list}\\b`, 'gi');
  const ADD = new RegExp(`\\b([A-Za-z]\\w*)\\s*\\.\\s*${kind.add}\\b`, 'gi');
  const SUB = /^\s*(?:(?:Public|Private|Friend|Static)\s+)*(?:Sub|Function|Property\s+\w+)\s+\w+\s*\((.*)\)/i;
  for (const line of all) {
    const d = DECL.exec(line);
    if (d && !/^\s*(?:Private|Public)\s+(?:Sub|Function|Property|Declare|Enum|Type|Const|Event)\b/i.test(line)) {
      for (const m of d[1].matchAll(AS_SPRITE)) { declared.add(m[1].toLowerCase()); sprites.add(m[1].toLowerCase()); }
    }
    const sub = SUB.exec(line);
    if (sub) for (const m of sub[1].matchAll(PARAM)) sprites.add(m[1].toLowerCase());
    for (const m of line.matchAll(/\bSet\s+([A-Za-z]\w*)\s*(?:\([^)]*\))?\s*=/gi)) setNames.add(m[1].toLowerCase());
    for (const m of line.matchAll(EACH)) {
      setNames.add(m[1].toLowerCase());
      if (games.has(m[2].toLowerCase())) sprites.add(m[1].toLowerCase());
    }
    for (const m of line.matchAll(/\bFor\s+Each\s+([A-Za-z]\w*)\s+In\b/gi)) setNames.add(m[1].toLowerCase());
    // `s.Health = 3` (a statement, so at the start of the line or after a colon or Then / Else) makes Health a property of the program's own
    for (const m of line.matchAll(/(?:^|:|\bThen\b|\bElse\b)\s*([A-Za-z]\w*)\s*\.\s*([A-Za-z]\w*)\s*=/gi)) assigned.add(m[2].toLowerCase());
    for (const m of line.matchAll(/(?:^|:|\bThen\b|\bElse\b)\s*\.\s*([A-Za-z]\w*)\s*=/gi)) assigned.add(m[1].toLowerCase());   // in a With block
  }

  const custom = is2d ? new Map<string, Def>() : definedModels(games, all, mine, report);
  const used = new Set<string>();
  for (const line of mine) {
    // ... and as code sets them
    if (is2d) for (const m of line.matchAll(/\b([A-Za-z]\w*)\s*\.\s*(ScreenWidth|ScreenHeight)\s*=\s*(\d+(?:\.\d+)?)\b/gi)) {
      const c = games.get(m[1].toLowerCase());
      if (c && Number(m[3]) > MAX_SCREEN_PX) report(`${m[1]}.${m[2]} = ${m[3]}: ${twipsHint(c)}`);
    }
    // looks written as literals
    for (const m of line.matchAll(ADD)) {
      if (!games.has(m[1].toLowerCase())) continue;
      const look = literal(callArgs(line.slice(m.index! + m[0].length))[1]);
      const name = look === null ? null : lookName(look);
      const problem = look === null ? null : name !== null
        ? (namedLook(named, name) === undefined ? `${unknownSpriteText(name)} The project's sprites: ${Object.keys(named ?? {}).map(n => `@${n}`).join(', ') || 'none'}.` : null)
        : kind.lookProblem(look, custom);
      if (problem) report(`${m[1]}.${kind.add}: ${problem}`);
    }
    // a 3D texture written as a literal: one of the texture words, a sprite or a picture file, as the run time takes it
    if (!is2d) for (const m of line.matchAll(/(?:\b([A-Za-z]\w*)|(?<![\w)]))\s*\.\s*Texture\s*=\s*("(?:[^"]|"")*")/gi)) {
      const t = literal(m[2]);
      if (t === null || !textureProblem(t)) continue;
      report(`${m[1] ?? ''}.Texture = "${t}": ${textureProblem(t)}`);
    }
    // members of Sprite variables
    for (const m of line.matchAll(/(?<![\w.])([A-Za-z]\w*)\s*\.\s*([A-Za-z]\w*)\b/g)) {
      const v = m[1].toLowerCase(), member = m[2].toLowerCase();
      if (!sprites.has(v)) continue;
      used.add(v);
      if (KNOWN.has(member) || assigned.has(member)) continue;
      // a short member (X, VY) is a prefix of many slips ("Yew"), so it is suggested only for a short word
      const near = closest(member, [...KNOWN.keys()].filter(k => k.length > 2 || member.length <= 2));
      report(`${m[1]}.${m[2]}: ${kind.object === 'Sprite' ? 'a Sprite' : 'an Object3D'} has no property ${m[2]}${near ? `. Did you mean ${m[1]}.${KNOWN.get(near)}?` : ` (one of your own must be assigned before it is read, such as ${m[1]}.${m[2]} = 0).`}`);
    }
  }
  for (const v of used) {
    if (!declared.has(v) || setNames.has(v)) continue;
    const name = [...allCode.matchAll(new RegExp(`\\b(${v})\\b`, 'gi'))][0]?.[1] ?? v;
    const game = [...games.values()][0].name;
    report(`${name} is used but never Set, so it is Nothing (run-time error 91). Create it first, such as ${kind.example(name, game)} in Form_Load.`);
  }
  if (is2d) for (const m of cameraMouseProblems([...games.values()], code, allCode)) report(m);
  // a sprite made both Solid and Fixed: Fixed is a screen position (a score) and leaves it out of Solid, so nothing stands on it
  // (live 2026-12-07: "fixed in place" platforms, and the hero fell through the floor: Game Over before the player could move)
  if (is2d) {
    const solid = new Map<string, string>(), fixed = new Set<string>();
    for (const line of mine) {
      for (const m of line.matchAll(/\b([A-Za-z]\w*)\s*\.\s*Solid\s*=\s*True\b/gi)) solid.set(m[1].toLowerCase(), m[1]);
      for (const m of line.matchAll(/\b([A-Za-z]\w*)\s*\.\s*Fixed\s*=\s*True\b/gi)) fixed.add(m[1].toLowerCase());
    }
    for (const [v, name] of solid) {
      if (fixed.has(v)) report(`${name}.Fixed = True with ${name}.Solid = True: Fixed means a place on the screen that ignores the camera (for a score), and a Fixed sprite is left out of Solid, so nothing stands on it or stops against it. A platform or wall stays where it is without Fixed: remove ${name}.Fixed = True.`);
    }
  }
  for (const m of collisionMixUps(mine)) report(m);
}

/**
 * In a Collision event, one of its two objects tested for two things on a line that does not look at the other one, such as
 * `If A.Tag = "asteroid" And A.Name = "ship"`: one object is not both, so the test is never true (live 2026-12-07: the AI
 * Wizard's space game, where the ship never hit an asteroid or picked up fuel, and its checks passed).
 */
export function collisionMixUps(lines: readonly string[]): string[] {
  const out: string[] = [];
  const START = /^\s*(?:(?:Public|Private|Friend|Static)\s+)*Sub\s+\w+_Collision\s*\(\s*(?:ByVal\s+|ByRef\s+)?([A-Za-z]\w*)[^,]*,\s*(?:ByVal\s+|ByRef\s+)?([A-Za-z]\w*)/i;
  const TEST = /\b([A-Za-z]\w*)\s*\.\s*(Tag|Name)\s*=\s*"([^"]*)"\s+And\s+\1\s*\.\s*(Tag|Name)\s*=\s*"([^"]*)"/gi;
  let params: [string, string] | null = null;
  for (const line of lines) {
    const start = START.exec(line);
    if (start) { params = [start[1], start[2]]; continue; }
    if (/^\s*End\s+Sub\b/i.test(line)) { params = null; continue; }
    if (!params) continue;
    for (const m of line.matchAll(TEST)) {
      const [whole, v, p1, l1, p2, l2] = m;
      const i = params.findIndex(x => x.toLowerCase() === v.toLowerCase());
      if (i < 0 || (p1.toLowerCase() === p2.toLowerCase() && l1.toLowerCase() === l2.toLowerCase())) continue;
      const other = params[1 - i];
      if (new RegExp(`\\b${other}\\b`, 'i').test(line)) continue;
      out.push(`${whole.trim()}: this tests one object (${v}) for both, which is never true, so the collision is never handled. ${v} and ${other} are the two objects that touch: test one of each, such as ${v}.${p1} = "${l1}" And ${other}.${p2} = "${l2}" (and the other way round).`);
    }
  }
  return out;
}
