// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { showRequestDialog } from '../../src/ai/requestDialog';
import { SOUND_INSTRUCTION } from '../../src/ai/soundNotes';
import { SPRITE_INSTRUCTION } from '../../src/ai/spriteNotes';
import { wizardDialog } from '../../src/ai/wizardDialog';
import { newControl, newProject } from '../../src/model/controls';

const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.dlg98 button')].find(b => b.textContent === text)!;
const checkbox = (label: string) => {
  const el = [...document.querySelectorAll('label')].find(l => l.textContent === label)!;
  return document.getElementById(el.htmlFor) as HTMLInputElement;
};
const options = (codeMode: boolean, withSfx: boolean, withGame = false) => {
  const f = newProject().forms[0];
  if (withSfx) f.controls.push(newControl(f, 'SoundFX', { left: 0, top: 0 }, null));
  if (withGame) f.controls.push(newControl(f, 'GameView', { left: 0, top: 0 }, null));
  return { itemName: 'Form1', form: f, codeMode, vision: false, formPictureDefault: false, backend: {} as never, renderFormPicture: vi.fn(async () => null) };
};
afterEach(() => { document.body.innerHTML = ''; });

test('Ask AI: "Add sound effects" on a form, or in code when the form has a SoundFX', async () => {
  let p = showRequestDialog(document, options(false, false));
  const box = checkbox('Add sound effects (SoundFX)');
  expect([box.checked, box.disabled]).toEqual([false, false]);
  box.click();
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = 'Make it a game';
  button('Ask AI').click();
  expect(await p).toMatchObject({ sound: true });

  p = showRequestDialog(document, options(true, false));
  expect(checkbox('Add sound effects (SoundFX)').disabled).toBe(true);
  button('Cancel').click(); await p;

  p = showRequestDialog(document, options(true, true));
  expect(checkbox('Add sound effects (SoundFX)').disabled).toBe(false);
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = 'x';
  button('Ask AI').click();
  expect((await p)?.sound).toBeUndefined();
});

test('the wizard ticks Sound effects for a game, until the user decides', async () => {
  const r = wizardDialog(document);
  const desc = document.querySelector<HTMLTextAreaElement>('.aiw-desc')!;
  const type = (t: string) => { desc.value = t; desc.dispatchEvent(new Event('input', { bubbles: true })); };
  const sound = checkbox('Sound effects');
  type('A tip calculator');
  expect(sound.checked).toBe(false);
  type('A snake game');
  expect(sound.checked).toBe(true);
  expect(document.querySelector('.aiw-preview')!.textContent).toContain(SOUND_INSTRUCTION);
  sound.click();   // unticked by hand: stays off
  type('A snake game with levels');
  expect(sound.checked).toBe(false);
  button('Cancel').click();
  await r;
});

test('the wizard example "Space shooter with sound" ticks Sound effects and Pixel-art sprites', async () => {
  vi.resetModules();   // a first wizard of the session: no remembered choices
  const { EXAMPLES, wizardDialog } = await import('../../src/ai/wizardDialog');
  const r = wizardDialog(document);
  const select = [...document.querySelectorAll<HTMLSelectElement>('.dlg98 select')].find(s => [...s.options].some(o => o.text === 'Space shooter with sound'))!;
  select.value = String(EXAMPLES.findIndex(e => e.label === 'Space shooter with sound'));
  select.dispatchEvent(new Event('change'));
  expect(checkbox('Sound effects').checked).toBe(true);
  expect(checkbox('Pixel-art sprites').checked).toBe(true);
  button('Cancel').click();
  await r;
});

test('new wizard examples update suggestions after Cancel and preserve only deliberate choices', async () => {
  vi.resetModules();
  const { EXAMPLES, wizardDialog } = await import('../../src/ai/wizardDialog');
  const choose = (label: string) => {
    const select = [...document.querySelectorAll<HTMLSelectElement>('.dlg98 select')].find(s => [...s.options].some(o => o.text === label))!;
    select.value = String(EXAMPLES.findIndex(e => e.label === label));
    select.dispatchEvent(new Event('change'));
  };
  const features = () => ['Sound effects', 'Pixel-art sprites', '3D models'].map(label => checkbox(label).checked);
  let r = wizardDialog(document);
  choose('Tip calculator');
  button('Cancel').click();
  await r;

  r = wizardDialog(document);
  choose('3D coin hunt');
  const afterNonGame = features();
  checkbox('Sound effects').click();
  button('Cancel').click();
  await r;

  r = wizardDialog(document);
  choose('Space shooter with sound');
  const afterManualSound = features();
  button('Cancel').click();
  await r;

  expect(afterNonGame).toEqual([true, false, true]);
  expect(afterManualSound).toEqual([false, true, false]);
});

test('Ask AI: "Pixel-art sprites" on a form, or in code when the form has a GameView', async () => {
  let p = showRequestDialog(document, options(false, false));
  const box = checkbox('Pixel-art sprites (GameView)');
  expect([box.checked, box.disabled]).toEqual([false, false]);
  box.click();
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = 'Make it a game';
  button('Ask AI').click();
  expect(await p).toMatchObject({ sprites: true });

  p = showRequestDialog(document, options(true, false));
  expect(checkbox('Pixel-art sprites (GameView)').disabled).toBe(true);
  button('Cancel').click(); await p;

  p = showRequestDialog(document, options(true, false, true));
  expect(checkbox('Pixel-art sprites (GameView)').disabled).toBe(false);
  button('Cancel').click(); await p;
});

test('the wizard ticks Pixel-art sprites for a game too, until the user decides', async () => {
  vi.resetModules();   // a first wizard of the session: no remembered choices
  const { wizardDialog } = await import('../../src/ai/wizardDialog');
  const r = wizardDialog(document);
  const desc = document.querySelector<HTMLTextAreaElement>('.aiw-desc')!;
  const type = (t: string) => { desc.value = t; desc.dispatchEvent(new Event('input', { bubbles: true })); };
  const sprites = checkbox('Pixel-art sprites');
  type('A tip calculator');
  expect(sprites.checked).toBe(false);
  type('A space shooter game');
  expect(sprites.checked).toBe(true);
  expect(document.querySelector('.aiw-preview')!.textContent).toContain(SPRITE_INSTRUCTION);
  sprites.click();
  type('A space shooter game with levels');
  expect(sprites.checked).toBe(false);
  button('Cancel').click();
  await r;
});

test('the wizard ticks 3D models (not Pixel-art sprites) for a 3D game, and the request asks for models of its own', async () => {
  vi.resetModules();   // a first wizard of the session: no remembered choices
  const { wizardDialog } = await import('../../src/ai/wizardDialog');
  const { MODEL_INSTRUCTION } = await import('../../src/ai/modelNotes');
  const r = wizardDialog(document);
  const desc = document.querySelector<HTMLTextAreaElement>('.aiw-desc')!;
  const type = (t: string) => { desc.value = t; desc.dispatchEvent(new Event('input', { bubbles: true })); };
  const models = checkbox('3D models');
  type('A tip calculator');
  expect(models.checked).toBe(false);
  type('A first person game, large explorable town, entrable shops and houses');
  expect(models.checked).toBe(true);
  expect(checkbox('Pixel-art sprites').checked).toBe(false);
  expect(document.querySelector('.aiw-preview')!.textContent).toContain(MODEL_INSTRUCTION);
  expect(MODEL_INSTRUCTION).toMatch(/Game3DView[\s\S]*DefineModel/);
  button('Cancel').click();
  await r;
});

test('Ask AI: "3D models" on a form, or in code when the form has a Game3DView', async () => {
  let p = showRequestDialog(document, options(false, false));
  checkbox('3D models (Game3DView)').click();
  (document.querySelector('.ai-prompt') as HTMLTextAreaElement).value = 'Make the town look better';
  button('Ask AI').click();
  const req = await p;
  expect(req).toMatchObject({ models: true });
  const { requestInstructions } = await import('../../src/ai/requestDialog');
  const { MODEL_INSTRUCTION } = await import('../../src/ai/modelNotes');
  expect(requestInstructions(req!)).toContain(MODEL_INSTRUCTION);

  p = showRequestDialog(document, options(true, false));
  expect(checkbox('3D models (Game3DView)').disabled).toBe(true);
  button('Cancel').click(); await p;
  const o = options(true, false);
  o.form.controls.push(newControl(o.form, 'Game3DView', { left: 0, top: 0 }, null));
  p = showRequestDialog(document, o);
  expect(checkbox('3D models (Game3DView)').disabled).toBe(false);
  button('Cancel').click(); await p;
});
