// Value model for the VibeBasic interpreter: VBValue, singletons, arrays,
// records, conversion and comparison. Pure TypeScript, no DOM.

import type { VBTypeName } from './ast';
import type { VBObject } from './host';
import { VBRuntimeError } from './errors';
import { VBDecimal, decCmp, decFromNumber, decFromText, decText, decToNumber } from './decimal';

export { VBDecimal };

// ---------------------------------------------------------------------------
// Singletons and compound values
// ---------------------------------------------------------------------------

export class EmptyT { readonly kind = 'empty' as const; toString() { return 'Empty'; } }
export class NullT { readonly kind = 'null' as const; toString() { return 'Null'; } }
export class NothingT { readonly kind = 'nothing' as const; toString() { return 'Nothing'; } }
export const Empty = new EmptyT();
export const Null = new NullT();
export const Nothing = new NothingT();

/**
 * A Variant of subtype Error (`CVErr(n)`, VarType 10). `Missing` is the value of an omitted Optional Variant
 * parameter without a default (`IsMissing`); VB6 makes it an Error value too (448 in the text).
 */
export class VBErrorValue {
  readonly kind = 'error' as const;
  constructor(readonly code: number) {}
  toString() { return `Error ${this.code}`; }
}
export const Missing = new VBErrorValue(448);

/** OLE date: `serial` is days since 1899-12-30, the fraction is the time of day. */
export interface VBDate { kind: 'date'; serial: number }

export type VBValue =
  | number | string | boolean | VBDate | VBDecimal | VBArray | VBRecord | VBObject | EmptyT | NullT | NothingT | VBErrorValue;

/** A by-reference slot (ByRef arguments, event arguments). */
export class VBRef {
  constructor(public value: VBValue) {}
}

// ---------------------------------------------------------------------------
// Counted references
// ---------------------------------------------------------------------------

/**
 * A value whose references the interpreter counts, so that it goes away with its last reference, as VB6 objects do: an
 * object of a class module (Class_Terminate runs) or a Collection / Dictionary (it lets go of its items). Arrays and
 * records hold counted references for the objects they keep (see `VBArray.owned`).
 */
export abstract class Counted {
  /** One more counted reference. */
  abstract hold(): void;
  /** One counted reference less. */
  abstract drop(): void;
  /** Kept where references are not counted (host code): it lives until the program ends. */
  abstract escape(): void;
}

/**
 * `on`: references are counted (set when the first object of a class module is made; before that no object can need
 * it). `sink`: where a Collection or Dictionary without references waits for the end of the statement (the running
 * program's `Runtime.queueDying`; set while its code runs).
 */
export const refCounting: { on: boolean; sink: ((c: RefContainer) => void) | null } = { on: false, sink: null };

/**
 * A host object that holds values and counts the references to itself (Collection, Dictionary): when the last one goes,
 * it lets go of its items (`releaseItems`), which may end objects of class modules.
 */
export abstract class RefContainer extends Counted {
  refs = 0;
  escaped = false;
  /** Waiting in the program's dying list. */
  dying = false;
  /** Counts references and holds its items: made while references are counted, and its items not let go yet. */
  counting = refCounting.on;

  hold(): void { if (this.counting) this.refs++; }
  drop(): void {
    if (!this.counting || --this.refs > 0 || this.escaped || this.dying || !refCounting.sink) return;
    this.dying = true;
    refCounting.sink(this);
  }
  escape(): void { this.escaped = true; }

  /** An item it now keeps: a counted reference (an object it does not count for lives until the end). */
  protected keep(v: VBValue): void {
    if (this.counting) holdValue(v);
    else escapeValue(v);
  }

  /** An item it no longer keeps. */
  protected letGo(v: VBValue): void {
    if (this.counting) dropValue(v);
  }

  /** No reference is left: it lets go of its items, for good (it counts nothing from now on). */
  releaseItems(): void {
    if (!this.counting) return;
    this.counting = false;
    for (const v of this.heldValues()) dropValue(v);
  }

  /** The values it holds references for. */
  protected abstract heldValues(): VBValue[];
}

/** A counted reference to `v` (an array or record stored somewhere holds its own: nothing to do for those). */
export function holdValue(v: VBValue): void {
  if (v instanceof Counted) v.hold();
}

/** `v` was let go: an object loses a reference, an array or record lets go of what it holds. */
export function dropValue(v: VBValue): void {
  if (v instanceof Counted) v.drop();
  else if (v instanceof VBArray || v instanceof VBRecord) v.release();
}

/** `v` is kept where references are not counted. */
export function escapeValue(v: VBValue): void {
  if (v instanceof Counted) v.escape();
}

/** A container (array or record) that holds `v` now: `v` reports its writes to it (see `touch`). */
function adopt(parent: VBArray | VBRecord, v: VBValue): void {
  if (v instanceof VBArray || v instanceof VBRecord) v.parent = parent;
}

/** A user-defined type instance (`Type ... End Type`). Keys are the interpreter's choice. */
export class VBRecord {
  /**
   * Holds counted references for the objects in its fields (records are always stored somewhere: a variable, an array
   * element, a field); false once it has let go of them (`release`).
   */
  owned = true;
  /** Counts the writes to its fields (and to arrays and records inside it): the debugger compares it. */
  version = 0;
  parent: VBArray | VBRecord | null = null;

  constructor(public typeName: string, public fields: Map<string, VBValue>) {
    for (const v of fields.values()) adopt(this, v);
  }

  /** Stores a converted value in a field. */
  put(key: string, v: VBValue): void {
    const old = this.fields.get(key);
    if (old !== v) {
      if (this.owned) { holdValue(v); if (old !== undefined) dropValue(old); }
      adopt(this, v);
    }
    this.fields.set(key, v);
    this.touch();
  }

  touch(): void {
    this.version++;
    if (this.parent !== null) this.parent.touch();
  }

  /** The record is gone (its variable, element or field let go of it): its objects lose a reference. */
  release(): void {
    if (!this.owned) return;
    this.owned = false;
    for (const v of this.fields.values()) dropValue(v);
  }

  /** Deep copy (records have value semantics). */
  clone(): VBRecord {
    const f = new Map<string, VBValue>();
    for (const [k, v] of this.fields) {
      holdValue(v);
      f.set(k, cloneValue(v));
    }
    return new VBRecord(this.typeName, f);
  }
}

function cloneValue(v: VBValue): VBValue {
  return v instanceof VBRecord || v instanceof VBArray ? v.clone() : v;
}

/**
 * A VB array. `fixed` is true for `Dim a(10)` (cannot be ReDim'd, error 10);
 * the interpreter passes `true` for those and leaves it false for `Dim a()`.
 * `init` makes the value of a fresh element (default: `defaultValue(elemType)`);
 * pass a factory for arrays of user types so each cell gets its own record.
 * A dimension with `hi = lo - 1` is allowed and empty (like `Array()`).
 * `VBArray.unallocated()` makes a dynamic array before its first `ReDim`
 * (`Dim a()`): it has no dimensions and every access is error 9.
 * More than `MAX_ARRAY_ELEMENTS` elements is error 7 (Out of memory).
 */
export class VBArray {
  bounds: [lo: number, hi: number][];
  private data: VBValue[] = [];
  /** `Dim a(3) As String * 5`: every element is padded or cut to this length (set with `fixedString`). */
  fixedLength?: number;
  /**
   * The number subtype of Variant elements whose value came from typed code (a ParamArray item `5&` is a Long for
   * TypeName), by storage offset, valid while the element still holds `of` (like `Variable.sub`).
   */
  private subs?: Map<number, { t: string; of: VBValue }>;
  /**
   * Stored in a variable, field, element or container (made by `Dim`, `ReDim` or `clone`): it holds counted references
   * for the objects in its elements and lets go of them in `release`. A temporary (`Array(a, b)`, a ParamArray, a
   * built-in's result) holds none.
   */
  owned = false;
  /** Counts the writes to its elements (and to arrays and records inside them): the debugger compares it. */
  version = 0;
  parent: VBArray | VBRecord | null = null;
  /** The elements can be objects, arrays or records (Variant, Object, a class or a user type). */
  private readonly objects: boolean;

  constructor(
    public elemType: VBTypeName,
    bounds: [number, number][],
    public fixed = false,
    private init: () => VBValue = () => defaultValue(elemType),
  ) {
    this.objects = elemType === 'Variant' || elemType === 'Object' || typeof elemType === 'object';
    this.bounds = bounds.length === 0 && unallocating ? [] : checkBounds(bounds);
    this.data = this.bounds.length === 0 ? [] : this.fresh(this.bounds);
  }

  /** The array is stored now: it holds its elements' objects (`Dim a(3) As New Class1`). */
  own(): this {
    this.owned = true;
    if (this.objects) for (const v of this.data) { holdValue(v); adopt(this, v); }
    return this;
  }

  /** The array is gone (its variable or container let go of it): its objects lose a reference. */
  release(): void {
    if (!this.owned) return;
    this.owned = false;
    if (this.objects) for (const v of this.data) dropValue(v);
  }

  touch(): void {
    this.version++;
    if (this.parent !== null) this.parent.touch();
  }

  /** A dynamic array that has not been `ReDim`'d yet (`Dim a() As T`). */
  static unallocated(elemType: VBTypeName, init?: () => VBValue): VBArray {
    unallocating = true;
    try {
      return new VBArray(elemType, [], false, init);
    } finally {
      unallocating = false;
    }
  }

  /** An array of `String * n` (n spaces per element, stores padded or cut to n). */
  static fixedString(bounds: [number, number][] | null, n: number, fixed: boolean): VBArray {
    const init = () => fitFixed('', n);
    const a = bounds === null ? VBArray.unallocated('String', init) : new VBArray('String', bounds, fixed, init);
    a.fixedLength = n;
    return a;
  }

  /** False for a dynamic array before its first `ReDim` (and after `Erase`). */
  get allocated(): boolean { return this.bounds.length > 0; }

  /** Total number of elements. */
  get size(): number { return this.bounds.length === 0 ? 0 : sizeOf(this.bounds); }

  /** All elements in storage order (last index varies fastest). */
  values(): VBValue[] { return this.data.slice(); }

  get(idx: number[]): VBValue { return this.data[this.offset(idx)]; }

  /** The subtype noted for the element at `idx` with `noteSub`, while it still holds that value. */
  subAt(idx: number[]): string | undefined {
    if (!this.subs) return undefined;
    const o = this.offset(idx);
    const s = this.subs.get(o);
    return s && s.of === this.data[o] ? s.t : undefined;
  }

  noteSub(idx: number[], t: string | undefined): void {
    const o = this.offset(idx);
    if (t === undefined) this.subs?.delete(o);
    else (this.subs ??= new Map()).set(o, { t, of: this.data[o] });
  }

  /** Stores `v` after coercing it to the element type. */
  set(idx: number[], v: VBValue): void {
    const o = this.offset(idx);
    const n = this.fixedLength;
    const nv = n === undefined ? coerce(v, this.elemType) : fitFixed(toStr(v), n);
    if (this.objects) { this.setObject(o, nv); return; }
    if (this.data[o] === nv) return;   // an unchanged value is no write (Break When Value Changes)
    this.data[o] = nv;
    this.touch();
  }

  /** `set` of an element that can hold an object, array or record: the references change hands. */
  private setObject(o: number, nv: VBValue): void {
    const old = this.data[o];
    if (old === nv) return;
    if (this.owned) { holdValue(nv); dropValue(old); }
    adopt(this, nv);
    this.data[o] = nv;
    this.touch();
  }

  /**
   * ReDim. A fixed array gives error 10. With `preserve` only the last
   * dimension may change (same dimension count, same lower bound there),
   * otherwise error 9; existing elements that still fit are kept.
   */
  redim(bounds: [number, number][], preserve: boolean): void {
    if (this.fixed) throw new VBRuntimeError(10);
    const nb = checkBounds(bounds);
    const next = this.fresh(nb);
    const counted = this.owned && this.objects;
    /** Elements of `next` that are old ones (kept references); the others are new, the old ones not kept are let go. */
    const moved = counted ? new Uint8Array(next.length) : null;
    const kept = counted ? new Uint8Array(this.data.length) : null;
    if (preserve) {
      const last = nb.length - 1;
      const ok = nb.length === this.bounds.length
        && nb.every((b, i) => i === last ? b[0] === this.bounds[i][0] : b[0] === this.bounds[i][0] && b[1] === this.bounds[i][1]);
      if (!ok && this.bounds.length > 0) throw new VBRuntimeError(9);
      const old = this.bounds;
      for (let flat = 0; flat < this.data.length; flat++) {
        // decompose the old flat offset into indexes, then re-place it in `next`
        const idx: number[] = new Array(old.length);
        let rest = flat;
        for (let d = old.length - 1; d >= 0; d--) {
          const n = old[d][1] - old[d][0] + 1;
          idx[d] = old[d][0] + (rest % n);
          rest = Math.floor(rest / n);
        }
        if (idx[last] > nb[last][1]) continue;
        const at = offsetIn(nb, idx);
        next[at] = this.data[flat];
        if (moved) { moved[at] = 1; kept![flat] = 1; }
      }
    }
    if (moved) {
      for (let i = 0; i < this.data.length; i++) if (!kept![i]) dropValue(this.data[i]);
      for (let i = 0; i < next.length; i++) if (!moved[i]) { holdValue(next[i]); adopt(this, next[i]); }
    }
    this.bounds = nb;
    this.data = next;
    this.touch();
  }

  /** Deep copy. */
  clone(): VBArray {
    const c = this.bounds.length === 0
      ? VBArray.unallocated(this.elemType, this.init)
      : new VBArray(this.elemType, this.bounds.map(b => [b[0], b[1]] as [number, number]), this.fixed, this.init);
    c.data = this.data.map(cloneValue);
    c.fixedLength = this.fixedLength;
    if (this.subs) c.subs = new Map(this.subs);
    return c.own();
  }

  private fresh(b: [number, number][]): VBValue[] {
    const n = sizeOf(b);
    const out: VBValue[] = new Array(n);
    for (let i = 0; i < n; i++) out[i] = this.init();
    return out;
  }

  private offset(idx: number[]): number { return offsetIn(this.bounds, idx); }
}

/** Pads or truncates to a `String * n` length. */
export function fitFixed(s: string, n: number): string {
  return s.length >= n ? s.slice(0, n) : s.padEnd(n, ' ');
}

/** Set while `VBArray.unallocated` runs, so the constructor accepts zero dimensions. */
let unallocating = false;

/** Arrays larger than this (2^26 elements) are error 7, Out of memory. */
export const MAX_ARRAY_ELEMENTS = 2 ** 26;

/** Bounds are rounded like `CLng` (banker's rounding); more than `MAX_ARRAY_ELEMENTS` elements is error 7. */
function checkBounds(bounds: [number, number][]): [number, number][] {
  if (bounds.length === 0) throw new VBRuntimeError(9);
  const out = bounds.map(([lo, hi]) => {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) throw new VBRuntimeError(6);
    const l = bankers(lo);
    const h = bankers(hi);
    if (h < l - 1) throw new VBRuntimeError(9);
    return [l, h] as [number, number];
  });
  if (sizeOf(out) > MAX_ARRAY_ELEMENTS) throw new VBRuntimeError(7);
  return out;
}

function sizeOf(b: [number, number][]): number {
  let n = 1;
  for (const [lo, hi] of b) n *= hi - lo + 1;
  return n;
}

function offsetIn(bounds: [number, number][], idx: number[]): number {
  if (idx.length !== bounds.length || bounds.length === 0) throw new VBRuntimeError(9);
  let off = 0;
  for (let d = 0; d < bounds.length; d++) {
    const i = bankers(idx[d]);
    const [lo, hi] = bounds[d];
    if (!(i >= lo && i <= hi)) throw new VBRuntimeError(9);
    off = off * (hi - lo + 1) + (i - lo);
  }
  return off;
}

// ---------------------------------------------------------------------------
// Type tests
// ---------------------------------------------------------------------------

export function isDate(v: VBValue): v is VBDate {
  return typeof v === 'object' && !(v instanceof EmptyT) && (v as VBDate).kind === 'date'
    && typeof (v as VBDate).serial === 'number';
}

/** A host object (`VBObject`): any object value that is not Empty, Null, Nothing, an array, a record, a date, a Decimal or an Error value. */
export function isObject(v: VBValue): v is VBObject {
  return typeof v === 'object' && !(v instanceof EmptyT) && !(v instanceof NullT) && !(v instanceof NothingT)
    && !(v instanceof VBArray) && !(v instanceof VBRecord) && !isDate(v) && !(v instanceof VBDecimal) && !(v instanceof VBErrorValue);
}

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Round half to even (VB6 integer conversion). Never returns -0. */
export function bankers(n: number): number {
  const fl = Math.floor(n);
  const diff = n - fl;
  let r: number;
  if (diff < 0.5) r = fl;
  else if (diff > 0.5) r = fl + 1;
  else r = fl % 2 === 0 ? fl : fl + 1;
  return r === 0 ? 0 : r;
}

const SINGLE_MAX = 3.402823466e38;
const CURRENCY_MAX = 922337203685477.5807;

/** A Single value: the IEEE single nearest to `n`; error 6 beyond the Single range. */
export function toSingle(n: number): number {
  const f = Math.fround(n);
  if (!Number.isFinite(f) || f > SINGLE_MAX || f < -SINGLE_MAX) throw new VBRuntimeError(6);
  return f;
}

const POW10: number[] = [];
for (let i = -60; i <= 60; i++) POW10[i + 60] = Number(`1e${i}`);

/**
 * A Single value as VB6 shows it: its 7 significant digits, as a Double (`toSingle(1/3)` is 0.3333333432674408, shown
 * .3333333). The interpreter uses this where a Single leaves Single-typed code for text or a Variant (Print, `&`, CStr,
 * a String or Variant variable, a Label), so that later display gives the same digits without knowing the type.
 */
export function single7(f: number): number {
  const x = f < 0 ? -f : f;
  if (x === 0 || !Number.isFinite(x)) return f;
  const k = 6 - Math.floor(Math.log10(x));
  const r = k >= 0 ? Math.round(x * POW10[k + 60]) / POW10[k + 60] : Math.round(x / POW10[60 - k]) * POW10[60 - k];
  return f < 0 ? -r : r;
}

/** True for a value that may be a Single that is not whole (an IEEE single); the code's type decides (staticTypes.ts). */
export const maybeSingle = (v: VBValue): v is number => typeof v === 'number' && Math.fround(v) === v && Math.floor(v) !== v;

/** A Currency value: 4 decimals (banker's rounding); error 6 beyond the Currency range. */
export function toCurrency(n: number): number {
  const r = bankers(Number((n * 10000).toPrecision(15))) / 10000;
  if (!(Math.abs(r) <= CURRENCY_MAX)) throw new VBRuntimeError(6);
  return r;
}

/** Parse VB numeric text: spaces around, `&H`/`&O`, `.` decimal. `undefined` if not numeric. */
function parseNumber(text: string): number | undefined {
  const s = text.trim();
  if (s === '') return undefined;
  const m = /^&([HhOo])([0-9A-Fa-f]+)(&?)$/.exec(s);
  if (m) {
    const hex = m[1].toLowerCase() === 'h';
    if (!(hex ? /^[0-9A-Fa-f]+$/ : /^[0-7]+$/).test(m[2])) return undefined;
    const v = parseInt(m[2], hex ? 16 : 8);
    if (v > 0xFFFFFFFF) return undefined;
    if (m[3] === '' && v <= 0xFFFF) return v >= 0x8000 ? v - 0x10000 : v; // Integer literal
    return v >= 0x80000000 ? v - 0x100000000 : v; // Long literal
  }
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(s)) return undefined;
  return Number(s);
}

/**
 * Numeric text as VB6 reads it when it converts a string to a number (CDbl, CCur, IsNumeric, arithmetic, comparison):
 * like `parseNumber`, and also with thousands separators in the whole part (`1,000`), a currency symbol before or after
 * the number (`$12`, `-$5`, `$-5`), a negative number in parentheses (`(5)`) and a trailing sign (`5-`). The decimal
 * point is `.` and the thousands separator `,` (the separators Format writes). `undefined` if not numeric.
 */
export function parseNumberText(text: string): number | undefined {
  const n = parseNumber(text);
  if (n !== undefined) return n;
  const normalized = decoratedNumber(text);
  return normalized === undefined ? undefined : Number(normalized);
}

/** Removes currency, grouping and sign decorations without rounding the digits. */
function decoratedNumber(text: string): string | undefined {
  if (!/[,$()]|[+-]\s*$/.test(text)) return undefined;
  let s = text.trim();
  let neg = false;
  if (s.startsWith('(') && s.endsWith(')')) { neg = true; s = s.slice(1, -1).trim(); }
  const m = /^([+-]?)\s*(\$?)\s*([+-]?)\s*(\d+(?:,\d+)*(?:\.\d*)?|\.\d+)(?:[eE]([+-]?\d+))?\s*(\$?)\s*([+-]?)$/.exec(s);
  if (!m) return undefined;
  const [, sign1, cur1, sign2, digits, exp, cur2, sign3] = m;
  if ((cur1 && cur2) || [sign1, sign2, sign3].filter(Boolean).length > 1 || (neg && (sign1 || sign2 || sign3))) return undefined;
  const sign = neg || sign1 === '-' || sign2 === '-' || sign3 === '-' ? '-' : '';
  return sign + digits.replace(/,/g, '') + (exp === undefined ? '' : `e${exp}`);
}

/** Follow an object's default member to a plain value; Nothing is error 91. */
function resolve(v: VBValue): VBValue {
  if (v instanceof NothingT) throw new VBRuntimeError(91);
  if (isObject(v)) {
    if (v.defaultMember === undefined) throw new VBRuntimeError(438);
    return resolve(v.getMember(v.defaultMember, []));
  }
  return v;
}

export function toNumber(v: VBValue): number {
  v = resolve(v);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? -1 : 0;
  if (typeof v === 'string') {
    const n = parseNumberText(v);
    if (n === undefined) throw new VBRuntimeError(13);
    if (!Number.isFinite(n)) throw new VBRuntimeError(6);
    return n;
  }
  if (v instanceof EmptyT) return 0;
  if (v instanceof NullT) throw new VBRuntimeError(94);
  if (isDate(v)) return v.serial;
  if (v instanceof VBDecimal) return decToNumber(v);
  throw new VBRuntimeError(13);
}

/** CDec, and the other operand of arithmetic with a Decimal: error 13 for text that is not a number, 94 for Null. */
export function toDecimal(v: VBValue): VBDecimal {
  v = resolve(v);
  if (v instanceof VBDecimal) return v;
  if (typeof v === 'string') {
    const direct = decFromText(v);
    if (direct !== undefined) return direct;
    const normalized = decoratedNumber(v);
    if (normalized !== undefined) return decFromText(normalized)!;
  }
  return decFromNumber(toNumber(v));
}

/** CStr of a Double: up to 15 significant digits, no leading space, VB-style exponent. */
/** Text of a number with `prec` significant digits (15 for a Double, 7 for a Single), in E notation from 10^prec. */
function numberToStr(n: number, prec = 15): string {
  if (!Number.isFinite(n)) throw new VBRuntimeError(6);
  if (n === 0) return '0';
  const neg = n < 0;
  const [mant, expStr] = Math.abs(n).toExponential(prec - 1).split('e');
  const e = Number(expStr);
  const digits = mant.replace('.', '').replace(/0+$/, '') || '0';
  let out: string;
  if (e >= -4 && e < prec) {
    if (e >= 0) {
      const padded = digits.padEnd(e + 1, '0');
      const frac = padded.slice(e + 1);
      out = padded.slice(0, e + 1) + (frac ? '.' + frac : '');
    } else {
      out = '0.' + '0'.repeat(-e - 1) + digits;
    }
  } else {
    out = digits[0] + (digits.length > 1 ? '.' + digits.slice(1) : '')
      + 'E' + (e < 0 ? '-' : '+') + String(Math.abs(e)).padStart(2, '0');
  }
  return neg ? '-' + out : out;
}

/** Text of a Single as VB6 writes it: 7 significant digits, E notation from 1E+07 (`1.234568E+07`). */
export const singleToStr = (n: number): string => numberToStr(n, 7);

export function toStr(v: VBValue): string {
  v = resolve(v);
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return numberToStr(v);
  if (v instanceof VBDecimal) return decText(v);
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (v instanceof EmptyT) return '';
  if (v instanceof NullT) throw new VBRuntimeError(94);
  if (isDate(v)) return dateToText(v);
  if (v instanceof VBErrorValue) return `Error ${v.code}`;
  throw new VBRuntimeError(13);
}

export function toBool(v: VBValue): boolean {
  v = resolve(v);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase();
    if (t === 'true') return true;
    if (t === 'false') return false;
  }
  return toNumber(v) !== 0;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const OLE_EPOCH_DAYS = 25569; // serial of 1970-01-01
const DAY_MS = 86400000;

/**
 * Build a date from calendar parts (months/days/time may overflow and roll
 * over). Before 1899-12-30 the time fraction counts away from zero, as in OLE.
 */
export function dateFrom(y: number, m: number, d: number, h = 0, n = 0, s = 0): VBDate {
  const dt = new Date(0);
  dt.setUTCFullYear(y, m - 1, d); // setUTCFullYear keeps years 0-99 as-is
  dt.setUTCHours(0, 0, 0, 0);
  const days = Math.round(dt.getTime() / DAY_MS) + OLE_EPOCH_DAYS;
  const frac = (h * 3600 + n * 60 + s) / 86400;
  return { kind: 'date', serial: days < 0 ? days - frac : days + frac };
}

/** Calendar day of an OLE serial, relative to 1899-12-30. */
export const dateDay = (serial: number): number => Math.trunc(serial) + 0;

/** The fraction of the calendar day elapsed, including for negative serials. */
export const dateTimeFraction = (serial: number): number => Math.abs(serial % 1);

/** Days on a chronological scale, where adding a fraction always moves forward. */
export const dateToDays = (serial: number): number => serial < 0 ? dateDay(serial) + dateTimeFraction(serial) : serial;

/** Converts chronological days back to the OLE representation. */
export function dateFromDays(days: number): VBDate {
  if (days >= 0) return { kind: 'date', serial: days };
  const day = Math.floor(days);
  const serial = day - (days - day);
  // Rounding a fraction up to a full day advances to the next midnight.
  return { kind: 'date', serial: serial === day - 1 ? day + 1 : serial };
}

/** Split a serial into calendar parts (inverse of `dateFrom`). */
export function dateParts(serial: number): { y: number; m: number; d: number; h: number; n: number; s: number } {
  let days = dateDay(serial);
  let secs = Math.round(dateTimeFraction(serial) * 86400);
  if (secs >= 86400) { secs -= 86400; days++; }
  const dt = new Date((days - OLE_EPOCH_DAYS) * DAY_MS);
  return {
    y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(),
    h: Math.floor(secs / 3600), n: Math.floor((secs % 3600) / 60), s: secs % 60,
  };
}

/**
 * How `toStr` (CStr, `&`, Print) turns a date into text. The default is a
 * locale-free ISO-like text. A running Program makes its own locale-based
 * formatter current only while its code executes (see `Runtime.activate` and
 * `runGenerator`), so several Programs with different locales do not leak
 * into each other.
 */
export type DateTextFormatter = (v: VBDate) => string;
const defaultDateText: DateTextFormatter = v => dateToPlaceholder(v);
let dateToText: DateTextFormatter = defaultDateText;
/** Installs `fn` (undefined = default) as the current formatter and returns the previous one, for restoring. */
export function setDateTextFormatter(fn: DateTextFormatter | undefined): DateTextFormatter {
  const prev = dateToText;
  dateToText = fn ?? defaultDateText;
  return prev;
}

/** Locale-free text for a date (the default for `toStr`). */
function dateToPlaceholder(v: VBDate): string {
  const p = dateParts(v.serial);
  const p2 = (x: number) => String(x).padStart(2, '0');
  const date = `${String(p.y).padStart(4, '0')}-${p2(p.m)}-${p2(p.d)}`;
  return p.h || p.n || p.s ? `${date} ${p2(p.h)}:${p2(p.n)}:${p2(p.s)}` : date;
}

/**
 * How text becomes a date in the program's locale (CDate, IsDate, assigning
 * a string to a Date): installed and restored with the date-text formatter
 * by a running Program (see `setDateTextFormatter`), so the text CStr gives
 * for a date can be read back. Undefined: only the locale-free forms.
 */
export type DateTextParser = (text: string) => VBDate | undefined;
let textToDate: DateTextParser | undefined;
/** Installs `fn` as the current locale date parser and returns the previous one, for restoring. */
export function setDateTextParser(fn: DateTextParser | undefined): DateTextParser | undefined {
  const prev = textToDate;
  textToDate = fn;
  return prev;
}

/** VB's two-digit year window: 0-29 is 2000-2029, 30-99 is 1930-1999. */
export function pivotYear(y: number): number {
  return y <= 29 ? 2000 + y : y <= 99 ? 1900 + y : y;
}

/**
 * Text to date: a number, the locale's short date and/or long time
 * (`localeParser`, by default the one of the running program), then the
 * locale-free `yyyy-mm-dd[ hh:nn[:ss]]` and `m/d/yyyy[ hh:nn[:ss]]` (also `m/d/yy`).
 */
export function parseDate(text: string, localeParser: DateTextParser | undefined = textToDate): VBDate | undefined {
  const s = text.trim();
  const num = parseNumber(s);
  if (num !== undefined) return { kind: 'date', serial: num };
  const fromLocale = localeParser?.(s);
  if (fromLocale) return fromLocale;
  const t = String.raw`(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?`;
  let y: number, m: number, d: number, rest: string[];
  let mm = new RegExp(String.raw`^(\d{4})-(\d{1,2})-(\d{1,2})${t}$`).exec(s);
  if (mm) { y = +mm[1]; m = +mm[2]; d = +mm[3]; rest = mm.slice(4); }
  else {
    mm = new RegExp(String.raw`^(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})${t}$`).exec(s);
    if (!mm) return undefined;
    m = +mm[1]; d = +mm[2]; y = mm[3].length === 2 ? pivotYear(+mm[3]) : +mm[3]; rest = mm.slice(4);
  }
  const [h, n, sec] = rest.map(x => (x === undefined ? 0 : +x));
  return validDate(y, m, d, h, n, sec);
}

/** The date for these parts, or undefined when a part is out of range (Feb 30, 25:00). */
export function validDate(y: number, m: number, d: number, h: number, n: number, sec: number): VBDate | undefined {
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || n > 59 || sec > 59) return undefined;
  const out = dateFrom(y, m, d, h, n, sec);
  return dateParts(out.serial).d === d ? out : undefined; // reject Feb 30 etc.
}

// ---------------------------------------------------------------------------
// Coercion
// ---------------------------------------------------------------------------

/** toNumber that also rejects NaN/Infinity (overflow). */
function finite(v: VBValue): number {
  const n = toNumber(v);
  if (!Number.isFinite(n)) throw new VBRuntimeError(6);
  return n;
}

function intInRange(v: VBValue, lo: number, hi: number): number {
  const n = bankers(finite(v));
  if (n < lo || n > hi) throw new VBRuntimeError(6);
  return n;
}

/**
 * A hex or octal string converted to a Long (CLng, or assigned to a Long variable), or undefined for any other text. VB6
 * converts a string to a Long with VarI4FromStr, which reads `&H`/`&O` digits at the target's own size: up to &HFFFFFFFF,
 * wrapping past &H7FFFFFFF. So CLng("&HFFFF") is 65535, while the literal &HFFFF (an Integer) and CInt("&HFFFF") are -1
 * (issue #13). Past 32 bits it is an overflow.
 */
function longFromText(text: string): number | undefined {
  const m = /^&([HhOo])([0-9A-Fa-f]+)&?$/.exec(text.trim());
  if (!m) return undefined;
  const hex = m[1].toLowerCase() === 'h';
  if (!(hex ? /^[0-9A-Fa-f]+$/ : /^[0-7]+$/).test(m[2])) return undefined;
  const v = parseInt(m[2], hex ? 16 : 8);
  if (v > 0xFFFFFFFF) throw new VBRuntimeError(6);
  return v >= 0x80000000 ? v - 0x100000000 : v;
}

/** Convert `v` for assignment to a variable of type `t` (error 6 overflow, 13 mismatch, 94 Null). */
export function coerce(v: VBValue, t: VBTypeName): VBValue {
  if (typeof t === 'object') {
    if ('userType' in t) {
      if (v instanceof VBRecord && v.typeName.toLowerCase() === t.userType.toLowerCase()) return v;
      throw new VBRuntimeError(13);
    }
    return coerceObject(v, t.objectType, t.classModule);
  }
  switch (t) {
    case 'Variant': return v;
    case 'Object': return coerceObject(v, 'Object');
    case 'Integer': return intInRange(v, -32768, 32767);
    case 'Long': return typeof v === 'string' ? longFromText(v) ?? intInRange(v, -2147483648, 2147483647) : intInRange(v, -2147483648, 2147483647);
    case 'Byte': return intInRange(v, 0, 255);
    case 'Single': return toSingle(finite(v));
    case 'Double': return finite(v);
    case 'Currency': return toCurrency(finite(v));
    case 'String': return toStr(v);
    case 'Boolean': return toBool(v);
    case 'Date': {
      if (isDate(v)) return v;
      if (typeof v === 'string') {
        const d = parseDate(v);
        if (!d) throw new VBRuntimeError(13);
        return d;
      }
      return { kind: 'date', serial: toNumber(v) };
    }
  }
}

/**
 * An object (or Nothing) for a variable of type `typeName`; an object that knows its types may become a view of itself
 * (`asType`). A type that is a class module takes only objects that know their types (a Collection is error 13).
 */
function coerceObject(v: VBValue, typeName: string, classModule?: true): VBValue {
  if (v instanceof NothingT) return v;
  if (isObject(v)) {
    if (!v.asType) {
      if (classModule) throw new VBRuntimeError(13);
      return v;
    }
    const r = v.asType(typeName);
    if (r === undefined) throw new VBRuntimeError(13);
    return r;
  }
  throw new VBRuntimeError(13);
}

export function defaultValue(t: VBTypeName): VBValue {
  if (typeof t === 'object') {
    return 'userType' in t ? new VBRecord(t.userType, new Map()) : Nothing;
  }
  switch (t) {
    case 'Integer': case 'Long': case 'Single': case 'Double': case 'Currency': case 'Byte': return 0;
    case 'String': return '';
    case 'Boolean': return false;
    case 'Date': return { kind: 'date', serial: 0 };
    case 'Object': return Nothing;
    case 'Variant': return Empty;
  }
}

/** `TypeName()` of a value. Numbers carry no declared type: whole numbers report Integer/Long, others Double. */
export function vbTypeName(v: VBValue): string {
  if (v instanceof EmptyT) return 'Empty';
  if (v instanceof NullT) return 'Null';
  if (v instanceof NothingT) return 'Nothing';
  if (typeof v === 'string') return 'String';
  if (typeof v === 'boolean') return 'Boolean';
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      if (v >= -32768 && v <= 32767) return 'Integer';
      if (v >= -2147483648 && v <= 2147483647) return 'Long';
    }
    return 'Double';
  }
  if (v instanceof VBArray) {
    const e = v.elemType;
    return (typeof e === 'string' ? e : 'userType' in e ? e.userType : e.objectType) + '()';
  }
  if (v instanceof VBRecord) return v.typeName;
  if (isDate(v)) return 'Date';
  if (v instanceof VBDecimal) return 'Decimal';
  if (v instanceof VBErrorValue) return 'Error';
  return v.vbTypeName;
}

// ---------------------------------------------------------------------------
// Comparison
// ---------------------------------------------------------------------------

const cmp = <T extends number | string>(a: T, b: T): -1 | 0 | 1 => (a < b ? -1 : a > b ? 1 : 0);

/**
 * VB comparison. Two strings compare as text (case-insensitive in
 * `textMode`); Empty counts as "" next to a string and 0 next to a number;
 * a number against a numeric string compares numerically, against a
 * non-numeric string the number is the smaller. Null is error 94.
 */
export function compare(a: VBValue, b: VBValue, textMode = false): -1 | 0 | 1 {
  a = resolve(a);
  b = resolve(b);
  if (a instanceof NullT || b instanceof NullT) throw new VBRuntimeError(94);
  const aS = typeof a === 'string';
  const bS = typeof b === 'string';
  if (aS || bS) {
    if ((aS || a instanceof EmptyT) && (bS || b instanceof EmptyT)) {
      let x = aS ? (a as string) : '';
      let y = bS ? (b as string) : '';
      if (textMode) { x = x.toLowerCase(); y = y.toLowerCase(); }
      return cmp(x, y);
    }
    if (aS) {
      const n = parseNumberText(a as string);
      return n === undefined ? 1 : cmp(n, toNumber(b));
    }
    const n = parseNumberText(b as string);
    return n === undefined ? -1 : cmp(toNumber(a), n);
  }
  if (a instanceof VBDecimal || b instanceof VBDecimal) return decCmp(toDecimal(a), toDecimal(b));
  return cmp(toNumber(a), toNumber(b));
}
