// Built-ins called from VB source: name lookup, statement calls, $ variants, host dialogs, dates by locale.

import { Program } from '../../src/lang/interp/program';
import { TestHost } from './testHost';
import { likeMatch } from '../../src/lang/interp/operators';

async function run(body: string, opts: { locale?: string; appTitle?: string; setup?: (h: TestHost) => void; extra?: string } = {}) {
  const host = new TestHost();
  opts.setup?.(host);
  const src = `Sub Main()\n${body}\nEnd Sub\n${opts.extra ?? ''}`;
  const prog = new Program([{ name: 'Module1', kind: 'module', source: src }], host, { locale: opts.locale ?? 'en-US', appTitle: opts.appTitle });
  await prog.runEvent('Module1', 'Main');
  return host.lines();
}

test('DateSerial normalizes dates within range and rejects results outside years 100 through 9999', async () => {
  expect(await run(`Debug.Print Year(DateSerial(100, 1, 1)); Year(DateSerial(9999, 13, 0))
On Error Resume Next
Debug.Print DateSerial(100, 1, 0)
Debug.Print Err.Number
Err.Clear
Debug.Print DateSerial(9999, 12, 32)
Debug.Print Err.Number`)).toEqual([' 100  9999 ', ' 5 ', ' 5 ']);
});

test('DateAdd raises error 5 without overwriting the destination date', async () => {
  expect(await run(`Dim d As Date
d = DateSerial(2000, 1, 1)
On Error Resume Next
d = DateAdd("d", -1, DateSerial(100, 1, 1))
Debug.Print Err.Number; Year(d)
Err.Clear
d = DateAdd("s", 1, DateSerial(9999, 12, 31) + TimeSerial(23, 59, 59))
Debug.Print Err.Number; Year(d)`)).toEqual([' 5  2000 ', ' 5  2000 ']);
});

test('Array preserves explicit numeric Variant subtypes', async () => {
  expect(await run(`Dim v As Variant, n As Variant
n = CByte(1)
v = Array(CLng(1), CDbl(1), CSng(1.2), n)
Debug.Print TypeName(v(0)); " "; TypeName(v(1)); " "; TypeName(v(2)); " "; TypeName(v(3))`))
    .toEqual(['Long Double Single Byte']);
});

test('For Each preserves numeric element subtypes when iterating typed arrays', async () => {
  expect(await run(`Dim item As Variant, longs(0) As Long, singles(0 To 0, 0 To 0) As Single
longs(0) = 1
singles(0, 0) = 1.2
For Each item In longs
  Debug.Print TypeName(item); item
Next
For Each item In singles
  Debug.Print TypeName(item); item
Next`)).toEqual(['Long 1 ', 'Single 1.2 ']);
});


test('date functions follow the OLE time of day before the epoch', async () => {
  expect(await run(`Dim d As Date
d = CDate(-1.25)
Debug.Print CDbl(DateValue(d)); CDbl(TimeValue(d))
Debug.Print Weekday(d) = Weekday(DateSerial(1899, 12, 29))
Debug.Print DateDiff("d", DateSerial(1899, 12, 29), d)
Debug.Print DateDiff("h", d, CDate(-1.5))
Debug.Print Hour(DateAdd("h", 1, d))
Debug.Print CDbl(DateAdd("h", 18, d))
Debug.Print CDbl(DateAdd("d", 1, d))
Debug.Print DatePart("y", d)
Debug.Print Format(d, "w") = Format(DateSerial(1899, 12, 29), "w")`))
    .toEqual(['-1  .25 ', 'True', ' 0 ', ' 6 ', ' 7 ', ' 0 ', ' .25 ', ' 363 ', 'True']);
});

test('DateAdd reaches the OLE epoch at midnight from before the epoch', async () => {
  expect(await run(`Debug.Print CDbl(DateAdd("h", 22, #12/29/1899 2:00:00 AM#))
Debug.Print CDbl(DateAdd("s", 3, #12/29/1899 11:59:57 PM#))
Debug.Print Second(DateAdd("s", 4, #12/29/1899 11:59:57 PM#))
Debug.Print CDbl(DateAdd("s", 0, CDate(-1.9999999999))) = -1.9999999999`))
    .toEqual([' 0 ', ' 0 ', ' 1 ', 'True']);
});

test('$ variants and bare names', async () => {
  expect(await run(`Debug.Print Left$("abc", 2); Mid$("abcdef", 2, 3); UCase$("x"); Chr$(65); Trim$("  y "); Str$(5)
Debug.Print Format$(5, "00")
Debug.Print Len(Date) > 0
Debug.Print Timer >= 0
Debug.Print Rnd < 1
Debug.Print Year(Now) > 2020`)).toEqual(['abbcdXAy 5', '05', 'True', 'True', 'True', 'True']);
});

test('built-in statements: Randomize, DoEvents, MsgBox', async () => {
  const out = await run(`Randomize 3
Randomize
DoEvents
MsgBox "plain"
MsgBox "with title", vbInformation, "Hello"
Dim r As Integer
r = MsgBox("Really?", vbYesNo + vbQuestion)
Debug.Print r`, { setup: h => { h.msgBoxAnswers = [1, 1, 7]; } });
  expect(out).toEqual(['[MsgBox] plain', '[MsgBox] with title', '[MsgBox] Really?', ' 7 ']);
});

test('MsgBox default title and buttons reach the host', async () => {
  const host = new TestHost();
  const seen: [string, number, string][] = [];
  host.msgBox = async (p, b, t) => { seen.push([p, b, t]); return 6; };
  const src = `Sub Main()
MsgBox "a"
MsgBox "b", vbYesNo + vbQuestion + vbDefaultButton2
MsgBox "c", , "Mine"
End Sub
`;
  await new Program([{ name: 'Module1', kind: 'module', source: src }], host, { appTitle: 'Calc' }).runEvent('Module1', 'Main');
  expect(seen).toEqual([['a', 0, 'Calc'], ['b', 292, 'Calc'], ['c', 0, 'Mine']]);
  const host2 = new TestHost();
  host2.msgBox = async (_p, _b, t) => { seen.push(['', 0, t]); return 1; };
  await new Program([{ name: 'Module1', kind: 'module', source: src }], host2).runEvent('Module1', 'Main');
  expect(seen[3][2]).toBe('Project1');
});

test('InputBox', async () => {
  expect(await run(`Dim s As String
s = InputBox("Name?", "T", "Bob")
Debug.Print s
s = InputBox("Name?")
Debug.Print "[" & s & "]"`, { setup: h => { h.inputBoxAnswers = ['Ann']; } })).toEqual(['Ann', '[]']);
});

test('wrong argument count is error 450', async () => {
  const out = await run(`Debug.Print Left("a")`);
  expect(out).toEqual(['[Error 450 at Module1:2] Wrong number of arguments or invalid property assignment']);
});

test('invalid argument is error 5', async () => {
  expect(await run(`Debug.Print Mid("abc", 0)`)).toEqual(['[Error 5 at Module1:2] Invalid procedure call or argument']);
});

test('dates print and convert by locale', async () => {
  const body = `Dim d As Date
d = DateSerial(2026, 10, 22) + TimeSerial(13, 5, 0)
Debug.Print d
Debug.Print CStr(d)
Debug.Print "at " & d
Debug.Print DateSerial(2026, 10, 22)
Debug.Print TimeSerial(13, 5, 9)`;
  expect(await run(body, { locale: 'en-US' })).toEqual([
    '10/22/2026 1:05:00 PM', '10/22/2026 1:05:00 PM', 'at 10/22/2026 1:05:00 PM', '10/22/2026', '1:05:09 PM',
  ]);
  expect(await run(body, { locale: 'nb-NO' })).toEqual([
    '22.10.2026 13:05:00', '22.10.2026 13:05:00', 'at 22.10.2026 13:05:00', '22.10.2026', '13:05:09',
  ]);
});

test('constants resolve in code, user names win', async () => {
  expect(await run(`Debug.Print vbYes; vbCrLf = Chr(13) & Chr(10); vbRed`)).toEqual([' 6 True 255 ']);
  expect(await run(`Dim vbYes As Integer
vbYes = 99
Debug.Print vbYes`)).toEqual([' 99 ']);
});

test('Format and Array from code', async () => {
  expect(await run(`Dim a As Variant
a = Array(10, 20, 30)
Debug.Print UBound(a); a(1)
Debug.Print Format(1234.5, "#,##0.00"); "|"; Format(0.256, "0%")
Debug.Print Join(Split("a-b-c", "-"), "+")
Debug.Print IIf(1 > 2, "yes", "no")
Debug.Print TypeName(Null); TypeName(3.5); VarType("x")`)).toEqual([' 2  20 ', '1,234.50|26%', 'a+b+c', 'no', 'NullDouble 8 ']);
});

test('LoadPicture goes to the host', async () => {
  const host = new TestHost();
  const paths: string[] = [];
  host.loadPicture = async p => { paths.push(p); return 'handle' as never; };
  const src = `Sub Main()\nDim p As Variant\np = LoadPicture("a.bmp")\nDebug.Print p\nEnd Sub\n`;
  await new Program([{ name: 'Module1', kind: 'module', source: src }], host).runEvent('Module1', 'Main');
  expect(paths).toEqual(['a.bmp']);
  expect(host.lines()).toEqual(['handle']);
});

// ---- review fixes: no process-global state between Programs ----
import { dateFrom, toStr } from '../../src/lang/values';

const DATE_SRC = `Sub Main()
Debug.Print DateSerial(2026, 10, 22) + TimeSerial(13, 5, 0)
DoEvents
Debug.Print CStr(DateSerial(2026, 10, 22)) & "|" & DateSerial(2026, 10, 22)
End Sub
`;
const newProg = (src: string, host: TestHost, locale?: string) =>
  new Program([{ name: 'Module1', kind: 'module', source: src }], host, locale ? { locale } : {});

test('date locale belongs to its Program, not to the last one constructed', async () => {
  const h1 = new TestHost();
  const h2 = new TestHost();
  const p1 = newProg(DATE_SRC, h1, 'en-US');
  newProg(DATE_SRC, h2, 'nb-NO'); // constructed later, never run
  await p1.runEvent('Module1', 'Main');
  expect(h1.lines()).toEqual(['10/22/2026 1:05:00 PM', '10/22/2026|10/22/2026']);
});

test('interleaved runs of two Programs keep their own locale', async () => {
  const h1 = new TestHost();
  const h2 = new TestHost();
  const p1 = newProg(DATE_SRC, h1, 'en-US');
  const p2 = newProg(DATE_SRC, h2, 'nb-NO');
  // DoEvents is awaited, so the two runs interleave
  await Promise.all([p1.runEvent('Module1', 'Main'), p2.runEvent('Module1', 'Main')]);
  expect(h1.lines()).toEqual(['10/22/2026 1:05:00 PM', '10/22/2026|10/22/2026']);
  expect(h2.lines()).toEqual(['22.10.2026 13:05:00', '22.10.2026|22.10.2026']);
});

test('the date formatter is restored after a run (outside code uses the default)', async () => {
  const h = new TestHost();
  await newProg(DATE_SRC, h, 'nb-NO').runEvent('Module1', 'Main');
  expect(toStr(dateFrom(2026, 10, 22))).toBe('2026-10-22');
});

test('Rnd sequence is per Program: fresh Programs repeat VB\'s fixed sequence', async () => {
  const src = `Sub Main()\nDebug.Print Rnd; Rnd; Rnd\nEnd Sub\n`;
  const outs: string[][] = [];
  for (let i = 0; i < 2; i++) {
    const h = new TestHost();
    await newProg(src, h, 'en-US').runEvent('Module1', 'Main');
    outs.push(h.lines());
  }
  expect(outs[0]).toEqual(outs[1]);
  expect(outs[0][0].startsWith(' .705547')).toBe(true); // VB's first value 0.7055475
  // a second run in the same Program continues the sequence
  const h = new TestHost();
  const p = newProg(src, h, 'en-US');
  await p.runEvent('Module1', 'Main');
  await p.runEvent('Module1', 'Main');
  expect(h.lines()[1]).not.toBe(h.lines()[0]);
});

test('Randomize in one Program does not disturb another', async () => {
  const src = `Sub Main()\nDebug.Print Rnd\nEnd Sub\n`;
  const rand = `Sub Main()\nRandomize 42\nDebug.Print Rnd\nEnd Sub\n`;
  const a = new TestHost();
  const pa = newProg(src, a);
  await newProg(rand, new TestHost()).runEvent('Module1', 'Main');
  await pa.runEvent('Module1', 'Main');
  const b = new TestHost();
  await newProg(src, b).runEvent('Module1', 'Main');
  expect(a.lines()).toEqual(b.lines());
});

describe('locale date text reads back (final review)', () => {
  const roundTrip = `Dim d As Date, t As Date, s As String
d = DateSerial(2026, 10, 22)
s = CStr(d)
Debug.Print s; " "; IsDate(s); " "; CDate(s) = d
t = d + TimeSerial(14, 5, 9)
s = CStr(t)
Debug.Print s; " "; IsDate(s); " "; CDate(s) = t
s = CStr(TimeSerial(9, 30, 0))
Debug.Print s; " "; IsDate(s); " "; CDate(s) = TimeSerial(9, 30, 0)
d = s
Debug.Print Hour(d); Minute(d)`;

  test('en-US', async () => {
    expect(await run(roundTrip, { locale: 'en-US' })).toEqual([
      '10/22/2026 True True', '10/22/2026 2:05:09 PM True True', '9:30:00 AM True True', ' 9  30 ',
    ]);
  });

  test('nb-NO', async () => {
    expect(await run(roundTrip, { locale: 'nb-NO' })).toEqual([
      '22.10.2026 True True', '22.10.2026 14:05:09 True True', '9:30:00 True True', ' 9  30 ',
    ]);
  });

  test('de-DE', async () => {
    expect(await run(roundTrip, { locale: 'de-DE' })).toEqual([
      '22.10.2026 True True', '22.10.2026 14:05:09 True True', '9:30:00 True True', ' 9  30 ',
    ]);
  });

  test('locale order, two-digit years by the VB window, short times, invalid dates', async () => {
    expect(await run(`Debug.Print Format(CDate("1.2.2026"), "yyyy-mm-dd"); " "; Format(CDate("22.10.26"), "yyyy-mm-dd"); " "; Format(CDate("1.1.45"), "yyyy-mm-dd")
Debug.Print Format(CDate("22.10.2026 7:05"), "yyyy-mm-dd hh:nn:ss"); " "; IsDate("30.2.2026"); IsDate("22.10.2026 25:00"); IsDate("hello")
Debug.Print Format(CDate("2026-10-22"), "yyyy-mm-dd"); " "; Format(CDate("10/22/2026"), "yyyy-mm-dd")`, { locale: 'nb-NO' }))
      .toEqual(['2026-02-01 2026-10-22 1945-01-01', '2026-10-22 07:05:00 FalseFalseFalse', '2026-10-22 2026-10-22']);
    expect(await run(`Debug.Print Format(CDate("1/2/26"), "yyyy-mm-dd"); " "; Format(CDate("1/2/1930 12:00:00 AM"), "yyyy-mm-dd hh:nn"); " "; Format(CDate("1/2/30 12:15 pm"), "yyyy-mm-dd hh:nn")`, { locale: 'en-US' }))
      .toEqual(['2026-01-02 1930-01-02 00:00 1930-01-02 12:15']);
  });

  test('date literals stay locale-free', async () => {
    expect(await run('Debug.Print Format(#1/2/2026#, "yyyy-mm-dd"); " "; Format(#1/2/2026 2:05:09 PM#, "hh:nn:ss")', { locale: 'en-GB' }))
      .toEqual(['2026-01-02 14:05:09']);
  });

  test('the parser of one Program does not leak into another', async () => {
    const host = new TestHost();
    // a Norwegian month name: en-US reads 22.10.2026 too (VB6 swaps day and month when the month is out of range)
    const src = 'Sub Main()\nDebug.Print IsDate("22. okt. 2026")\nEnd Sub\n';
    const us = new Program([{ name: 'Module1', kind: 'module', source: src }], host, { locale: 'en-US' });
    const no = new Program([{ name: 'Module1', kind: 'module', source: src }], host, { locale: 'nb-NO' });
    await no.runEvent('Module1', 'Main');
    await us.runEvent('Module1', 'Main');
    expect(host.lines()).toEqual(['True', 'False']);
  });
});

test('ParamArray collects the remaining arguments in a 0-based Variant array', async () => {
  const src = `Sub Show(ByVal head As String, ParamArray args() As Variant)
Debug.Print head; LBound(args); UBound(args)
Dim i As Integer, t As Long
For i = LBound(args) To UBound(args)
t = t + args(i)
Next
Debug.Print t
End Sub
Sub Main()
Show "a", 1, 2, 3
Show "b"
End Sub
`;
  const host = new TestHost();
  const prog = new Program([{ name: 'Module1', kind: 'module', source: src }], host, { locale: 'en-US' });
  await prog.runEvent('Module1', 'Main');
  expect(host.lines()).toEqual(['a 0  2 ', ' 6 ', 'b 0 -1 ', ' 0 ']);
});

test('ParamArray with a parenthesised ByRef first argument: the first is a copy, the rest are collected', async () => {
  const src = `Sub Bump(n As Long, ParamArray more() As Variant)
n = n + 100
Debug.Print UBound(more); more(0)
End Sub
Sub Main()
Dim x As Long, s As Single
x = 1: s = 0.1
Bump x, 7
Debug.Print x
Bump (x), s
Debug.Print x
End Sub
`;
  const host = new TestHost();
  const prog = new Program([{ name: 'Module1', kind: 'module', source: src }], host, { locale: 'en-US' });
  await prog.runEvent('Module1', 'Main');
  expect(host.lines()).toEqual([' 0  7 ', ' 101 ', ' 0  .1 ', ' 101 ']);
});

test('Time$ and Date$ are VB6 strings: hh:mm:ss and mm-dd-yyyy', async () => {
  const [t, d, ty] = await run(`Debug.Print Time$
Debug.Print Date$
Debug.Print TypeName(Time$)`);
  expect(t).toMatch(/^\d\d:\d\d:\d\d$/);
  expect(d).toMatch(/^\d\d-\d\d-\d{4}$/);
  expect(ty).toBe('String');
});

test('a time with AM/PM and no minutes; DateValue/TimeValue of Null', async () => {
  expect(await run(`Debug.Print CDate("3 PM"), IsDate("3pm"), CDate("11/2/2026 9 AM")
Debug.Print TimeValue("3 PM"), IsNull(DateValue(Null)), IsNull(TimeValue(Null))`))
    .toEqual(['3:00:00 PM    True          11/2/2026 9:00:00 AM', '3:00:00 PM    True          True']);
});

test('a call whose first argument starts with parentheses goes on after them: Foo (a + b) / 2, c', async () => {
  expect(await run(`Dim x As Integer
x = 8
Show (2 + 4) / 2, 10
If x > 1 Then Show (1 + 1) * 3, 1
Show (5), 6
Show (7) - 2 & "", 0`, { extra: 'Sub Show(a, b)\n    Debug.Print a; b\nEnd Sub\n' })).toEqual([' 3  10 ', ' 6  1 ', ' 5  6 ', '5 0 ']);
});

test('Hex and Oct of a negative Long are 32-bit even in the Integer range; a negative Integer stays 16-bit', async () => {
  expect(await run(`Dim l As Long, i As Integer, d As Double
l = -1: i = -1: d = -1
Debug.Print Hex(-1&); " "; Hex(l); " "; Hex(d); " "; Oct(l); " "; Hex(i); " "; Hex(-1); " "; Hex(-32769)`))
    .toEqual(['FFFFFFFF FFFFFFFF FFFFFFFF 37777777777 FFFF FFFF FFFF7FFF']);
});

test('Like with the same pattern again (cached), binary and text compare kept apart', async () => {
  expect([likeMatch('ABC', 'a*'), likeMatch('ABC', 'a*', true), likeMatch('ABC', 'a*'), likeMatch('abc', 'a*')]).toEqual([false, true, false, true]);
  expect(await run(`Dim i As Long, n As Long
For i = 1 To 3
  If "ABC" Like "a*" Then n = n + 1
  If "abc" Like "a*" Then n = n + 10
Next
Debug.Print n`)).toEqual([' 30 ']);
});

test('ReDim Preserve of a one-dimension array keeps its elements (also object elements)', async () => {
  expect(await run(`Dim a() As Long, v() As Variant, i As Long
For i = 0 To 4
  ReDim Preserve a(1 To i + 1): a(i + 1) = i * 10
Next
ReDim Preserve a(1 To 3)
ReDim v(2): Set v(1) = New Collection: v(1).Add 7
ReDim Preserve v(5)
Debug.Print a(1); a(3); UBound(a); v(1)(1); IsEmpty(v(5))`)).toEqual([' 0  20  3  7 True']);
});
