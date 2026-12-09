// Issues 115-118: RichTextBox Find with a Unicode case expansion, invalid .frx offsets, the DateAdd range, Font Strikethrough.
import { expect, test } from 'vitest';
import { BUILTINS } from '../src/lang/builtins';
import { dateFrom, type VBValue } from '../src/lang/values';
import { TestHost } from './lang/testHost';
import { findText, RTF_MATCH_CASE } from '../src/run/objects/richOps';
import { importFrm } from '../src/model/vb6Import';
import type { ControlDef, FontValue } from '../src/model/types';

const testCtx = { host: new TestHost(), locale: 'en-US' };
const call = (n: string, ...a: VBValue[]) => BUILTINS.get(n.toLowerCase())!.fn(a, testCtx);

test('#115 Find keeps positions in the original text when lowercasing would change its length', () => {
  const text = 'İ cat ';
  expect(findText(text, 'cat', 0, Infinity, 0)).toBe(2);
  expect(findText(text, 'cat', 0, 5, 0)).toBe(2);
  expect(findText(text, 'cat', 0, 5, RTF_MATCH_CASE)).toBe(2);
  expect(findText('A İx', 'İX', 0, Infinity, 0)).toBe(2);
  expect(findText('Hello WORLD', 'world', 0, Infinity, 0)).toBe(6);
});

test('#117 DateAdd rejects day and time results outside 1/1/100 to 12/31/9999', () => {
  expect(() => call('DateAdd', 'd', -1, dateFrom(100, 1, 1))).toThrow();
  expect(() => call('DateAdd', 's', 1, dateFrom(9999, 12, 31, 23, 59, 59))).toThrow();
  expect(() => call('DateAdd', 'ww', 1, dateFrom(9999, 12, 30))).toThrow();
  expect(call('DateAdd', 'd', 1, dateFrom(9999, 12, 30))).toEqual(dateFrom(9999, 12, 31));
});

const frm = (body: string[]) => ['VERSION 5.00', 'Begin VB.Form Form1', ...body, 'End', 'Attribute VB_Name = "Form1"', ''].join('\r\n');
const ctl = (f: { controls: ControlDef[] }, name: string) => f.controls.find(c => c.name === name)!;

test('#116 an .frx reference past the end of the file is reported, and valid empty ones are kept', async () => {
  const frx = new Uint8Array([0x01, 0x00, 0x01, 0x00, 0x41, 0x00, 0x00, 0x00]);
  const warnings: string[] = [];
  const { form } = await importFrm(frm([
    '  Begin VB.ListBox List1', '    List = "Form1.frx":000F', '  End',
    '  Begin VB.TextBox Text1', '    Text = "Form1.frx":000F', '  End',
    '  Begin VB.ListBox List2', '    List = "Form1.frx":0000', '  End',
    '  Begin VB.TextBox Text2', '    Text = "Form1.frx":0005', '  End',
    '  Begin VB.ListBox List3', '    List = "Form1.frx":0002', '  End',
  ]), () => frx, 'Form1.frm', w => warnings.push(w));
  expect(warnings.some(w => w.includes('List1.List'))).toBe(true);
  expect(warnings.some(w => w.includes('Text1.Text'))).toBe(true);
  expect(ctl(form, 'List2').props.List).toEqual(['A']);
  expect(ctl(form, 'Text2').props.Text).toBe('');
  expect(warnings.some(w => w.includes('List3.List'))).toBe(true);   // count 1, item length 0x4100: cut short
  expect(warnings.some(w => w.includes('List2') || w.includes('Text2'))).toBe(false);
});

test('#118 a Font block keeps Strikethrough', async () => {
  const { form } = await importFrm(frm([
    '  Begin VB.Label Label1',
    '    BeginProperty Font', '      Name = "Arial"', '      Size = 9.75', '      Weight = 400', '      Underline = 0', '      Italic = 0', '      Strikethrough = -1', '    EndProperty',
    '  End',
  ]), () => null, 'Form1.frm', () => {});
  expect((ctl(form, 'Label1').props.Font as FontValue).strikethrough).toBe(true);
});
