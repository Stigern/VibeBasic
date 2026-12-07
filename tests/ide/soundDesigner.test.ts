// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { presetSpec } from '../../src/audio/recipe';
import { renderSound } from '../../src/audio/sound';
import type { CustomEditorEnv } from '../../src/ide/imageListEditor';
import { editSounds, itemsOf, listProblem, SLIDERS, sliderValue, soundsEditor, withSlider } from '../../src/ide/soundDesigner';
import { getPropDef, newProject } from '../../src/model/controls';

const flush = () => new Promise(r => setTimeout(r, 0));
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].filter(b => b.textContent === text);
const input = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLInputElement;
const typeIn = (el: HTMLInputElement, text: string) => { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); };
HTMLCanvasElement.prototype.getContext = (() => null) as never;   // jsdom has no canvas: the waveform is skipped
afterEach(() => { document.body.innerHTML = ''; });

function env(value: string[], backend: Record<string, unknown> = {}) {
  const p = newProject();
  const apply = vi.fn();
  const cell = document.createElement('div');
  document.body.append(cell);
  const e: CustomEditorEnv = { doc: document, backend: backend as never, project: p, form: p.forms[0], type: 'SoundFX', def: getPropDef('SoundFX', 'Sounds')!, value, cell, apply };
  return { e, apply, cell };
}

test('itemsOf keeps names as written and drops lines without a name or recipe', () => {
  expect(itemsOf(['Coin | coin', '', 'nopipe', '|laser', 'boom|explosion:length=1'])).toEqual([
    { name: 'Coin', recipe: 'coin' }, { name: 'boom', recipe: 'explosion:length=1' }]);
});

test('listProblem: names needed, unique, without | or :, and recipes valid', () => {
  expect(listProblem([{ name: 'a', recipe: 'coin' }, { name: 'b', recipe: 'laser:slide=-24' }])).toBeNull();
  expect(listProblem([{ name: ' ', recipe: 'coin' }])).toBe('Every sound needs a name.');
  expect(listProblem([{ name: 'a:b', recipe: 'coin' }])).toMatch(/cannot contain/);
  expect(listProblem([{ name: 'A', recipe: 'coin' }, { name: 'a', recipe: 'coin' }])).toBe('There are two sounds named "a".');
  expect(listProblem([{ name: 'x', recipe: 'explosoin' }])).toMatch(/^x: Unknown sound preset "explosoin"/);
});

test('sliders read and write a spec, pitch relative to the preset', () => {
  const pitch = SLIDERS.find(d => d.key === 'pitch')!, length = SLIDERS.find(d => d.key === 'length')!;
  const s = presetSpec('coin');
  expect(sliderValue(pitch, s, 'coin')).toBe(1);
  const up = withSlider(pitch, s, 'coin', 2);
  expect(up.freq).toBe(s.freq * 2);
  expect(sliderValue(pitch, up, 'coin')).toBe(2);
  expect(withSlider(length, s, 'coin', 0.5).length).toBe(0.5);
  for (const d of SLIDERS) expect(Number.isFinite(sliderValue(d, s, 'coin')), d.key).toBe(true);
});

test.each([',', ';'])('accepted %s shorthand plays the same Win tune and sliders preserve the preset', async separator => {
  const recipe = `win${separator}length=1`;
  const { e } = env([`fanfare|${recipe}`]);
  const done = editSounds(e);
  const shown = input('Preset').value;
  typeIn(input('Length'), '1000');
  const changed = input('Recipe').value;
  button('Cancel')[0].click();
  await done;
  expect(shown).toBe('win');
  expect(changed).toBe('win:length=3');
  const actual = renderSound(recipe, 8000).samples!;
  const expected = renderSound('win:length=1', 8000).samples!;
  expect(actual.length).toBe(expected.length);
  expect(actual.every((sample, index) => sample === expected[index])).toBe(true);
});

test.each(['win', 'lose'])('%s disables only controls the tune renderer cannot use', async preset => {
  const { e } = env([`fanfare|${preset}`]);
  const done = editSounds(e);
  const unsupported = ['Slide', 'Attack', 'Release'].map(input);
  const whileTune = unsupported.map(s => s.disabled);
  const pitchDisabled = input('Pitch').disabled;
  typeIn(input('Recipe'), 'coin');
  const whileEffect = unsupported.map(s => s.disabled);
  button('Cancel')[0].click();
  await done;
  expect(whileTune).toEqual([true, true, true]);
  expect(pitchDisabled).toBe(false);
  expect(whileEffect).toEqual([false, false, false]);
});

test('the Sounds row shows the count and opens the designer; other rows are left alone', () => {
  const { e, cell } = env(['coin|coin', 'jump|jump']);
  expect(soundsEditor(e)).not.toBeNull();
  expect(cell.textContent).toContain('(2 sounds)');
  expect(soundsEditor({ ...e, value: [] })).not.toBeNull();
  expect(cell.textContent).toContain('(None)');
  expect(soundsEditor({ ...e, def: getPropDef('SoundFX', 'Volume')! })).toBeNull();
  expect(soundsEditor({ ...e, type: 'ListBox' })).toBeNull();
});

test('the designer edits the list; OK applies it once, an invalid list is refused, Cancel changes nothing', async () => {
  let { e, apply } = env(['coin|coin']);
  let done = editSounds(e);
  expect(input('Name').value).toBe('coin');
  expect(input('Recipe').value).toBe('coin');
  // a slider rewrites the recipe
  const len = input('Length');
  len.value = '1000'; len.dispatchEvent(new Event('input'));
  expect(input('Recipe').value).toBe('coin:length=3');
  // typing a recipe moves the preset
  typeIn(input('Recipe'), 'laser:slide=-12');
  expect((input('Preset') as unknown as HTMLSelectElement).value).toBe('laser');
  button('Add')[0].click();
  expect(input('Name').value).toBe('sound');
  typeIn(input('Name'), 'zap');
  typeIn(input('Recipe'), 'lazer');
  expect(document.querySelector('.sd98-message')!.textContent).toMatch(/Did you mean "laser"/);
  button('OK')[0].click();
  await flush();
  expect(document.querySelector('.dlg98')!.textContent).toMatch(/zap: Unknown sound preset "lazer"/);   // the message box
  button('OK').at(-1)!.click();
  await flush();
  typeIn(input('Recipe'), 'laser');
  button('OK')[0].click();
  await done;
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledWith(['coin|laser:slide=-12', 'zap|laser']);

  ({ e, apply } = env(['coin|coin']));
  done = editSounds(e);
  button('Remove')[0].click();
  button('Cancel')[0].click();
  await done;
  expect(apply).not.toHaveBeenCalled();

  ({ e, apply } = env(['coin|coin']));
  done = editSounds(e);
  button('OK')[0].click();   // nothing changed
  await done;
  expect(apply).not.toHaveBeenCalled();
});

test('Describe with AI: a small low-thinking request, a repair round, and ideas to use', async () => {
  const replies = ['[{"name":"door","recipe":"explosoin"}]', '[{"name":"door","recipe":"explosion:pitch=0.5"},{"name":"door","recipe":"hit"}]'];
  const aiChat = vi.fn(async () => replies.shift()!);
  const loadSettings = vi.fn(async () => ({ model: 'qwen', baseUrl: 'http://x/v1', thinking: 'high', maxTokens: 65536 }));
  const { e, apply } = env([], { aiChat, loadSettings });
  const done = editSounds(e);
  button('Ask AI')[0].click();
  await flush();
  expect(document.querySelector('.sd98-ai-status')!.textContent).toBe('Describe the sound first.');
  typeIn(input('Describe the sound'), 'a heavy door');
  button('Ask AI')[0].click();
  await vi.waitFor(() => expect(document.querySelectorAll('.sd98-idea')).toHaveLength(2));
  expect(aiChat).toHaveBeenCalledTimes(2);
  const call = aiChat.mock.calls[0] as unknown as [string, string, string, { content: string }[], string, { maxTokens: number }];
  expect(call[3][1].content).toContain('a heavy door');
  expect([call[4], call[5].maxTokens]).toEqual(['low', 16384]);
  expect(document.querySelector('.sd98-ai-status')!.textContent).toMatch(/^2 ideas/);
  const use = [...document.querySelectorAll<HTMLButtonElement>('.sd98-idea button')].filter(b => b.textContent === 'Use');
  use[0].click(); use[1].click();
  button('OK')[0].click();
  await done;
  expect(apply).toHaveBeenCalledWith(['door|explosion:pitch=0.5', 'door2|hit']);
});

test('a music line: notes only (no preset or sliders), checked, and kept by OK', async () => {
  expect(listProblem([{ name: 'theme', recipe: 'notes:T120 CDE' }])).toBeNull();
  expect(listProblem([{ name: 'theme', recipe: 'notes:T120 CHE' }])).toMatch(/^theme: Unknown note command "H"/);
  const { e, apply } = env(['theme|notes:T120 L8 CEGE']);
  const done = editSounds(e);
  expect([input('Pitch').disabled, input('Preset').disabled, input('Recipe').disabled, button('Play')[0].disabled]).toEqual([true, true, false, false]);
  expect(document.querySelector('.sd98-message')!.textContent).toMatch(/^Music/);
  typeIn(input('Recipe'), 'notes:T120 CXE');
  expect(document.querySelector('.sd98-message')!.textContent).toMatch(/"X"/);
  typeIn(input('Recipe'), 'notes:T140 CEG');
  button('OK')[0].click();
  await done;
  expect(apply).toHaveBeenCalledWith(['theme|notes:T140 CEG']);
});

test('Describe with AI without a model says where to set it up', async () => {
  const aiChat = vi.fn();
  const { e } = env([], { aiChat, loadSettings: async () => null });
  const done = editSounds(e);
  typeIn(input('Describe the sound'), 'a beep');
  button('Ask AI')[0].click();
  await vi.waitFor(() => expect(document.querySelector('.sd98-ai-status')!.textContent).toMatch(/Tools > Options > AI/));
  expect(aiChat).not.toHaveBeenCalled();
  button('Cancel')[0].click();
  await done;
});
