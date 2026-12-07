// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { IdeState } from '../../src/ide/ideState';
import { editProjectSprite, editSprite, stringAt } from '../../src/ide/spriteDesigner';
import { setSpriteCmd } from '../../src/model/commands';
import { readPixels } from '../../src/sprite/pixelEdit';

const flush = () => new Promise(r => setTimeout(r, 0));
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].filter(b => b.textContent === text);
const el = <T extends HTMLElement = HTMLInputElement>(label: string) => document.querySelector(`[aria-label="${label}"]`) as T;
const fire = (e: HTMLElement, type: string) => e.dispatchEvent(new Event(type, { bubbles: true }));
const setValue = (e: HTMLInputElement | HTMLSelectElement, value: string, type = 'change') => { e.value = value; fire(e, type); };
const look = () => el('Look').value;
HTMLCanvasElement.prototype.getContext = (() => null) as never;   // jsdom has no canvas: the pictures are skipped
afterEach(() => { document.body.innerHTML = ''; });

test('stringAt finds the VB string around the cursor, with "" escapes, not in comments', () => {
  const src = 'x = 1\nSet s = Game1.AddSprite("p", "sprite:alien", 10) \' "no"\ny = "a""b"';
  const at = src.indexOf('alien');
  expect(stringAt(src, at)).toEqual({ from: src.indexOf('sprite:'), to: src.indexOf('", 10'), text: 'sprite:alien' });
  expect(stringAt(src, src.indexOf('"sprite:'))!.text).toBe('sprite:alien');   // just before the opening quote
  expect(stringAt(src, src.indexOf(', 10'))!.text).toBe('sprite:alien');        // just after the closing quote
  expect(stringAt(src, src.indexOf('10)'))).toBeNull();
  expect(stringAt(src, src.indexOf('no'))).toBeNull();
  expect(stringAt(src, src.indexOf('a""b') + 1)!.text).toBe('a"b');
  expect(stringAt(src, 2)).toBeNull();
});

test('the preset controls write the look; OK returns it, Cancel returns null', async () => {
  const backend = {} as never;
  let done = editSprite(document, { backend, look: 'sprite:alien:color=green,seed=3', okLabel: 'Replace' });
  expect(look()).toBe('sprite:alien:color=green,seed=3');
  expect(el<HTMLSelectElement>('Preset').value).toBe('alien');
  expect(el('Seed').value).toBe('3');
  button('Next')[0].click();
  expect(look()).toBe('sprite:alien:color=green,seed=4');
  setValue(el('Size'), '6', 'input');
  expect(look()).toBe('sprite:alien:color=green,size=6,seed=4');
  setValue(el<HTMLSelectElement>('Outline'), 'none');
  expect(look()).toMatch(/outline=none/);
  setValue(el<HTMLSelectElement>('Outline'), 'auto');
  expect(look()).not.toMatch(/outline/);
  // a colour keeps the automatic outline automatic
  setValue(el('Color'), '#ff0000', 'input');
  expect(look()).toBe('sprite:alien:color=red,size=6,seed=4');
  // sixteen variants; a click picks its seed
  const variants = document.querySelectorAll<HTMLCanvasElement>('.spd98-variant');
  expect(variants).toHaveLength(16);
  variants[9].click();
  expect(look()).toBe('sprite:alien:color=red,size=6,seed=10');
  setValue(el<HTMLSelectElement>('Preset'), 'coin');
  expect(look()).toBe('sprite:coin');
  expect(button('Replace')).toHaveLength(1);
  button('Replace')[0].click();
  expect(await done).toBe('sprite:coin');

  done = editSprite(document, { backend });
  expect(look()).toBe('sprite:hero');
  button('Cancel')[0].click();
  expect(await done).toBeNull();
});

test('typing a look shows its problem and keeps OK from returning it', async () => {
  const done = editSprite(document, { backend: {} as never });
  const dialog = document.querySelector('.dlg98');
  setValue(el('Look'), 'sprite:allien', 'input');
  expect(document.querySelector('.spd98-message')!.textContent).toBe('Unknown sprite preset "allien". Did you mean "alien"?');
  expect(button('Copy look')[0].disabled).toBe(true);
  button('OK')[0].click();
  expect(document.querySelector('.dlg98')).toBe(dialog);
  el('Look').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  expect(document.querySelector('.dlg98')).toBe(dialog);
  expect(look()).toBe('sprite:allien');   // the text being typed is left alone
  setValue(el('Look'), 'sprite:bat:color=purple', 'input');
  expect(el<HTMLSelectElement>('Preset').value).toBe('bat');
  button('OK')[0].click();
  expect(await done).toBe('sprite:bat:color=purple');
});

test('Copy look doubles quotation marks in a valid pixel recipe for BASIC', async () => {
  const clipboardSetText = vi.fn(async () => {});
  const done = editSprite(document, { backend: { clipboardSetText } as never, look: 'pixels:": "=red' });
  button('Copy look')[0].click();
  button('Cancel')[0].click();
  await done;
  expect(clipboardSetText).toHaveBeenCalledWith('"pixels:"": ""=red"');
});

test('Convert to pixels, then draw with the pencil, mirror, fill and frames', async () => {
  const done = editSprite(document, { backend: {} as never, look: 'pixels:....|....:size=4' });
  expect(el('Pixel sprite').checked).toBe(true);
  const canvas = el<HTMLCanvasElement>('Pixel grid');
  const k = canvas.width / 4;   // the cell size; jsdom's rectangle is at 0, 0
  const mouse = (type: string, x: number, y: number, button = 0) => canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x * k + 1, clientY: y * k + 1, button }));
  mouse('mousedown', 0, 0); mouse('mousemove', 1, 0); document.dispatchEvent(new MouseEvent('mouseup'));
  expect(look()).toBe('pixels:rr..|....:size=4');
  el('Mirror').click();
  mouse('mousedown', 0, 1); document.dispatchEvent(new MouseEvent('mouseup'));
  expect(look()).toBe('pixels:rr..|r..r:size=4');
  mouse('mousedown', 0, 0, 2); document.dispatchEvent(new MouseEvent('mouseup'));   // right button: erase (mirrored)
  expect(look()).toBe('pixels:.r..|r..r:size=4');
  setValue(el('New color'), '#123456', 'input');
  button('Add')[0].click();
  el('Fill').click();
  mouse('mousedown', 2, 0);   // the empty cells joined to it
  expect(look()).toBe('pixels:.raa|raar:a=#123456,size=4');
  button('Add frame')[0].click();
  expect(document.querySelector('.spd98-frame')!.textContent).toBe('Frame 2 of 2');
  setValue(el('Grid width'), '2');
  expect(readPixels(look())!.frames).toEqual([['.r', 'ra'], ['.r', 'ra']]);
  button('Remove')[0].click();
  button('OK')[0].click();
  expect(await done).toBe('pixels:.r|ra:a=#123456,size=4');
});

test('Convert to pixels turns a preset into its grid; Preset goes back', async () => {
  const done = editSprite(document, { backend: {} as never, look: 'sprite:coin:seed=2' });
  button('Convert to pixels')[0].click();
  expect(look()).toMatch(/^pixels:/);
  expect(el('Pixel sprite').checked).toBe(true);
  el('Preset sprite').click();
  expect(look()).toBe('sprite:coin:seed=2');
  button('Cancel')[0].click();
  await done;
});

test('Copy look and Export PNG', async () => {
  const clipboardSetText = vi.fn(async () => {});
  const showSaveDialog = vi.fn(async () => 'C:\\sprites\\coin.png');
  const written: Uint8Array[] = [];
  const backend = { clipboardSetText, showSaveDialog,
    fioOpen: vi.fn(async () => ({ id: 7 })), fioWrite: vi.fn(async (_id: number, _pos: number, b: Uint8Array) => { written.push(b); }), fioClose: vi.fn(async () => {}) };
  const done = editSprite(document, { backend: backend as never, look: 'sprite:coin' });
  button('Copy look')[0].click();
  await flush();
  expect(clipboardSetText).toHaveBeenCalledWith('"sprite:coin"');
  button('Export PNG...')[0].click();
  await vi.waitFor(() => expect(written).toHaveLength(1));
  expect([...written[0].slice(1, 4)].map(c => String.fromCharCode(c)).join('')).toBe('PNG');
  expect(showSaveDialog.mock.calls[0]).toContain('coin.png');
  expect(document.querySelector('.spd98-message')!.textContent).toMatch(/^Saved C:\\sprites\\coin.png/);
  button('Cancel')[0].click();
  await done;
});

test('Describe with AI: a small request, a repair round, and ideas to use', async () => {
  const replies = ['[{"name":"bat","look":"sprite:batt"}]', '[{"name":"bat","look":"sprite:bat:color=purple"},{"name":"night","look":"bat:color=navy,seed=5"}]'];
  const aiChat = vi.fn(async () => replies.shift()!);
  const loadSettings = vi.fn(async () => ({ model: 'qwen', baseUrl: 'http://x/v1', thinking: 'high', maxTokens: 65536 }));
  const done = editSprite(document, { backend: { aiChat, loadSettings } as never });
  button('Ask AI')[0].click();
  await flush();
  expect(document.querySelector('.spd98-ai-status')!.textContent).toBe('Describe the sprite first.');
  setValue(el('Describe the sprite'), 'a purple bat', 'input');
  button('Ask AI')[0].click();
  await vi.waitFor(() => expect(document.querySelectorAll('.spd98-idea')).toHaveLength(2));
  expect(aiChat).toHaveBeenCalledTimes(2);
  const call = aiChat.mock.calls[0] as unknown as [string, string, string, { content: string }[], string, { maxTokens: number }];
  expect(call[3][1].content).toContain('a purple bat');
  expect([call[4], call[5].maxTokens]).toEqual(['low', 16384]);
  expect(document.querySelector('.spd98-ai-status')!.textContent).toMatch(/^2 ideas/);
  [...document.querySelectorAll<HTMLButtonElement>('.spd98-idea button')][1].click();
  expect(look()).toBe('sprite:bat:color=navy,seed=5');
  button('OK')[0].click();
  expect(await done).toBe('sprite:bat:color=navy,seed=5');
});

test('an animal or person shows a list for each part, which writes the look', async () => {
  const done = editSprite(document, { backend: {} as never, look: 'sprite:animal:ears=floppy,color=pink' });
  expect(el<HTMLSelectElement>('Part ears').value).toBe('floppy');
  expect(el<HTMLSelectElement>('Part tail').value).toBe('short');
  setValue(el<HTMLSelectElement>('Part tail'), 'curly');
  expect(look()).toBe('sprite:animal:ears=floppy,tail=curly,color=pink');
  // the accent follows a new colour until it is set
  setValue(el('Color'), '#ff0000', 'input');
  expect(look()).toBe('sprite:animal:ears=floppy,tail=curly,color=red');
  // another preset has no parts; person has its own
  setValue(el<HTMLSelectElement>('Preset'), 'alien');
  expect((document.querySelector('.spd98-parts') as HTMLElement).hidden).toBe(true);
  setValue(el<HTMLSelectElement>('Preset'), 'person');
  setValue(el<HTMLSelectElement>('Part hat'), 'crown');
  expect(look()).toBe('sprite:person:hat=crown');
  button('Cancel')[0].click();
  expect(await done).toBeNull();
});

test('Describe with AI: View and Effort shape the request, are remembered, and the AI\'s work shows live', async () => {
  localStorage.clear();
  let finish!: (v: string) => void;
  const aiChat = vi.fn((_u: string, _k: string, _m: string, _msgs: unknown, _lvl: unknown, opts: { onDelta(k: string, t: string): void; onUsage(u: unknown): void }) => {
    opts.onDelta('reasoning', 'a car from above');
    opts.onDelta('content', '[{"name":"car","look":"sprite:ship:color=red"}');
    return new Promise<string>(r => { finish = v => { opts.onUsage({ promptTokens: 900, completionTokens: 120, reasoningTokens: 80 }); r(v); }; });
  });
  const loadSettings = vi.fn(async () => ({ model: 'qwen', baseUrl: 'http://192.168.1.5:8000/v1', thinking: 'high', maxTokens: 65536 }));
  const done = editSprite(document, { backend: { aiChat, loadSettings, aiListModels: async () => [] } as never });
  expect(el<HTMLSelectElement>('View').value).toBe('any');
  expect(el<HTMLSelectElement>('Effort').value).toBe('normal');
  setValue(el<HTMLSelectElement>('View'), 'topdown');
  setValue(el<HTMLSelectElement>('Effort'), 'thorough');
  expect(document.querySelector('.spd98-ai-note')!.textContent).toMatch(/from straight above.*4 ideas/);
  setValue(el('Describe the sprite'), 'a red race car', 'input');
  button('Ask AI')[0].click();
  await vi.waitFor(() => expect(aiChat).toHaveBeenCalledTimes(1));
  const call = aiChat.mock.calls[0] as unknown as [string, string, string, { content: string }[], string, { maxTokens: number }];
  expect(call[3][1].content).toMatch(/^Make 4 variants of this sprite: a red race car\.\n.*ABOVE/);
  expect([call[4], call[5].maxTokens]).toEqual(['medium', 32768]);
  // while it works: the bar, the numbers, and the text it writes
  await vi.waitFor(() => expect(document.querySelector('.spd98-ai-status')!.textContent).toBe('Asking qwen (Thorough, Top-down)...'));
  expect((document.querySelector('.spd98-live') as HTMLElement).hidden).toBe(false);
  expect((document.querySelector('.spd98-busy') as HTMLElement).hidden).toBe(false);
  const panelText = () => document.querySelector('.ai-wait-stats')!.textContent!;
  await vi.waitFor(() => expect(panelText()).toMatch(/Writing the answer/));
  expect(panelText()).toMatch(/≈ 1 thinking, 1 answer/);
  expect(panelText()).toMatch(/192\.168\.1\.5:8000 \(LAN\)/);
  expect(button('Stop')).toHaveLength(1);
  finish('[{"name":"car","look":"sprite:ship:color=red"}]');
  await vi.waitFor(() => expect(document.querySelectorAll('.spd98-idea')).toHaveLength(1));
  expect(document.querySelector('.spd98-ai-status')!.textContent).toMatch(/^1 idea \(\d+\.\d s, 120 tokens\): Use one/);
  expect(panelText()).toMatch(/120 \(80 thinking\)/);
  expect(panelText()).toMatch(/^Now:DoneAnswer:1 idea/);
  expect(panelText()).not.toMatch(/At:/);
  expect(panelText()).toMatch(/Prompt:900 tokens/);
  expect((document.querySelector('.spd98-busy') as HTMLElement).hidden).toBe(true);
  button('Cancel')[0].click();
  await done;
  // the next designer starts from the same choices
  const again = editSprite(document, { backend: {} as never });
  expect([el<HTMLSelectElement>('View').value, el<HTMLSelectElement>('Effort').value]).toEqual(['topdown', 'thorough']);
  button('Cancel')[0].click();
  await again;
  localStorage.clear();
});

// ---- project sprites

const projectOpts = (sprites: Record<string, string>) => {
  const saved: [string, string, string | undefined][] = [];
  return { saved, o: {
    sprites: () => sprites,
    save: (name: string, l: string, from?: string) => {
      saved.push([name, l, from]);
      if (from) delete sprites[from];
      for (const k of Object.keys(sprites)) if (k.toLowerCase() === name.toLowerCase()) delete sprites[k];
      sprites[name] = l;
    },
  } };
};
const note = () => document.querySelector('.spd98-name-note')!.textContent;

test('Explorer Sprite Designer keeps the draft open when OK would discard a pending rename', async () => {
  const ide = new IdeState();
  ide.stack.execute(setSpriteCmd('player', 'sprite:hero'));
  ide.project.forms[0].code = 'Private Sub Form_Load()\n  Game1.AddSprite "p", "@player"\nEnd Sub';
  const done = editProjectSprite(ide, {} as never, document, 'player');
  const dialog = document.querySelector('.dlg98');
  setValue(el('Look'), 'sprite:coin', 'input');
  setValue(el('Sprite name'), 'hero', 'input');
  button('OK')[0].click();

  expect(document.querySelector('.dlg98')).toBe(dialog);
  expect(note()).toContain('Save to project');
  expect(look()).toBe('sprite:coin');
  expect(ide.project.sprites).toEqual({ player: 'sprite:hero' });

  setValue(el('Sprite name'), 'player', 'input');
  button('OK')[0].click();
  await done;
  expect(ide.project.sprites).toEqual({ player: 'sprite:coin' });
  expect(ide.project.forms[0].code).toContain('"@player"');
});

test('Save to project keeps the look under a name; OK then gives "@name"', async () => {
  const sprites: Record<string, string> = { coin: 'sprite:coin' };
  const { saved, o } = projectOpts(sprites);
  const done = editSprite(document, { backend: {} as never, look: 'sprite:alien:color=green', ...o });
  const name = el('Sprite name');
  setValue(name, 'coin', 'input');
  button('Save to project')[0].click();
  expect(note()).toBe('The project already has a sprite named coin.');
  expect(saved).toEqual([]);
  setValue(name, 'enemy', 'input');
  button('Save to project')[0].click();
  expect(saved).toEqual([['enemy', 'sprite:alien:color=green', undefined]]);
  expect(note()).toContain('Saved as @enemy');
  expect([...el<HTMLSelectElement>('Project sprites').options].map(x => x.textContent)).toEqual(['(new sprite)', '@coin', '@enemy']);
  // a change after saving: OK keeps it in the sprite, and the code gets the name
  button('Next')[0].click();
  button('OK')[0].click();
  expect(await done).toBe('@enemy');
  expect(sprites.enemy).toBe('sprite:alien:color=green,seed=2');
});

test('opened on "@name": the saved look; renaming saves it under the new name; Open picks another', async () => {
  const sprites: Record<string, string> = { player: 'sprite:knight:color=navy', coin: 'sprite:coin' };
  const { saved, o } = projectOpts(sprites);
  const done = editSprite(document, { backend: {} as never, name: 'Player', ...o });
  expect(look()).toBe('sprite:knight:color=navy');
  expect(el('Sprite name').value).toBe('player');
  expect(note()).toContain('Editing @player');
  setValue(el('Sprite name'), 'hero', 'input');
  button('Save to project')[0].click();
  expect(saved.at(-1)).toEqual(['hero', 'sprite:knight:color=navy', 'player']);
  setValue(el<HTMLSelectElement>('Project sprites'), 'coin');
  expect(look()).toBe('sprite:coin');
  // a name that is not the open sprite's: OK gives the look itself
  setValue(el('Sprite name'), '', 'input');
  button('OK')[0].click();
  expect(await done).toBe('sprite:coin');
});

test('Use in Ask AI... saves the sprite, closes the designer and asks about it', async () => {
  const sprites: Record<string, string> = {};
  const { saved, o } = projectOpts(sprites);
  const askAi = vi.fn();
  const done = editSprite(document, { backend: {} as never, look: 'sprite:bat', ...o, askAi });
  button('Use in Ask AI...')[0].click();
  expect(note()).toBe('Give the sprite a name.');
  expect(askAi).not.toHaveBeenCalled();
  setValue(el('Sprite name'), 'bat', 'input');
  button('Use in Ask AI...')[0].click();
  expect(await done).toBeNull();
  expect(saved).toEqual([['bat', 'sprite:bat', undefined]]);
  expect(askAi).toHaveBeenCalledWith('bat');
  expect(document.querySelector('.dlg98')).toBeNull();
});

test('without a project to save in, there is no Project sprite box', async () => {
  const done = editSprite(document, { backend: {} as never });
  expect(document.querySelector('.spd98-project')).toBeNull();
  button('Cancel')[0].click();
  expect(await done).toBeNull();
});
