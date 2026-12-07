// The Recordset object of the Data control (DAO), the ADO Data Control and Database.OpenRecordset / Connection.Execute: the
// rows of a query held in memory, a current record, and writes through parameterised SQL (by rowid).
//
// - A table name as the source reads `SELECT rowid, * FROM table`; a simple one-table SELECT gets the rowid added. Other
//   queries (joins, GROUP BY, views, tables without a rowid) give a read-only recordset (3027 on AddNew / Edit / Delete).
// - Positions: BOF before the first record, EOF after the last; both are True for an empty recordset.
// - DAO: Field values can be set only after Edit or AddNew (3020); moving without Update drops the changes. ADO: setting a
//   value starts the edit, and moving saves it (Update). After AddNew + Update the new record is current in ADO; DAO goes back
//   to the record that was current before AddNew (LastModified is the new one).
// - An owner (Data control, Adodc) is asked before every change of record (Validate / WillMove, and the saving of the bound
//   controls) and told afterwards (Reposition / MoveComplete, the bound controls show the record).
// - ADO from code: `New ADODB.Recordset` is closed until Open (LockType adLockReadOnly unless given, as in ADO). Filter (criteria
//   or adFilterNone) and Sort ("Field [ASC|DESC], ...") make a view of the records; Clone shares the records. Fields.Append
//   before Open makes a disconnected recordset held only in memory.

import type { OutSlot, VBObject } from '../../lang/host';
import { VBRuntimeError } from '../../lang/errors';
import { Empty, EmptyT, Nothing, NothingT, Null, NullT, VBArray, coerce, compare, isObject, toNumber, toStr, type VBValue } from '../../lang/values';
import type { DbQueryResult, DbValue } from '../../backend/backend';
import type { DbConnection } from './dbSession';
import { compileCriteria } from './criteria';
import { fieldKind, fieldSize, fieldTypeNumber, sameDb, toDb, toVB, type FieldKind } from './dbValues';

export type Flavor = 'dao' | 'ado';

/** The DAO vbDataAction* numbers: what an owner is told is about to happen. */
export const ACT = { cancel: 0, moveFirst: 1, movePrevious: 2, moveNext: 3, moveLast: 4, addNew: 5, update: 6, delete: 7, find: 8, bookmark: 9, close: 10, unload: 11 } as const;

export interface RecordsetOwner {
  /** Before a change of record (or Update / Delete / Close): false cancels it. The owner may write the bound controls' changes
   *  (`writeValues`, or `setValues` before an Update). */
  before(rs: RecordsetObject, action: number): Promise<boolean>;
  /** After it: `moved` when another record became current (Reposition / MoveComplete); the bound controls show the record. */
  after(rs: RecordsetObject, action: number, moved: boolean): Promise<void>;
  /** Records were added, changed or removed (DataGrid, DataList). */
  rowsChanged(rs: RecordsetObject): void;
}

export interface Column { name: string; decl: string; kind: FieldKind; /** The table column it writes to; null: not updatable. */ target: string | null }
interface Row { rowid: string | null; bm: number; values: DbValue[] }

const ROWID = '__vbrowid';
let bookmarkSeq = 0;

const given = (v: VBValue | undefined): v is VBValue => v !== undefined && !(v instanceof EmptyT);
const badArgs = (): VBRuntimeError =>
  new VBRuntimeError(3001, 'Arguments are of the wrong type, are out of acceptable range, or are in conflict with one another.');
const compileCriteriaOrBad = (c: string): void => { try { compileCriteria(c); } catch { throw badArgs(); } };
const notFound = (): VBRuntimeError => new VBRuntimeError(3265, 'Item cannot be found in the collection corresponding to the requested name or ordinal.');

/** The kind of an ADO DataTypeEnum (Fields.Append, Parameter.Type). */
export function adoKind(t: number): FieldKind {
  if ([2, 3, 16, 17, 18, 19, 20, 21].includes(t)) return 'long';
  if ([4, 5, 14, 131, 139].includes(t)) return 'double';
  if (t === 6) return 'currency';
  if (t === 11) return 'bool';
  if ([7, 133, 134, 135].includes(t)) return 'date';
  if ([8, 129, 130, 200, 202].includes(t)) return 'text';
  if (t === 201 || t === 203) return 'memo';
  if ([128, 204, 205].includes(t)) return 'binary';
  return 'variant';
}

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const quoteText = (value: string): string => `'${value.replace(/'/g, "''")}'`;
/** `[Order Details]`, `"x"` or `` `x` `` without the quotes. */
const unquote = (s: string): string => (/^\[.*\]$|^".*"$|^`.*`$/s.test(s) ? s.slice(1, -1) : s);

const SQL_START = /^\s*(select|with|values|pragma)\b/i;
const IDENT = String.raw`(?:"[^"]+"|\[[^\]]+\]|\x60[^\x60]+\x60|[\p{L}_][\p{L}\p{N}_]*)`;
const SIMPLE_SELECT = new RegExp(
  String.raw`^\s*select\s+(?!distinct\b|all\b)([\s\S]+?)\s+from\s+(${IDENT})(?:\s+(?:as\s+)?(?!(?:where|order|limit|group|join|inner|left|right|cross|natural|union|having)\b)([\p{L}_][\p{L}\p{N}_]*))?\s*((?:where|order\s+by|limit)\b[\s\S]*)?;?\s*$`, 'iu');
const AGGREGATE = /\b(count|sum|avg|min|max|total|group_concat)\s*\(|\bgroup\s+by\b|\bunion\b|\bjoin\b/i;

interface RowIdentity { table: string; id: string; valid: string }

function hiddenRowid(identity: RowIdentity, qualifier: string): string {
  return `CASE WHEN ${identity.valid} THEN CAST(${qualifier}.${identity.id} AS TEXT) END AS ${ROWID}`;
}

/** How a RecordSource is read: the SQL, and the table that SQL can write to (with the rowid added) when there is one. */
export function plan(source: string, commandType = 8): { sql: string; withRowid: ((identity: RowIdentity) => string) | null; table: string | null } {
  const s = source.trim().replace(/;\s*$/, '');
  const isTable = commandType === 2 || (commandType !== 1 && !SQL_START.test(s));
  if (isTable) {
    const t = unquote(s);
    return { sql: `SELECT * FROM ${quoteIdent(t)}`, withRowid: identity => `SELECT *, ${hiddenRowid(identity, quoteIdent(t))} FROM ${identity.table}`, table: t };
  }
  const m = SIMPLE_SELECT.exec(s);
  if (!m || AGGREGATE.test(s)) return { sql: s, withRowid: null, table: null };
  const [, fields, tableTok, alias] = m;
  // Append the private column so ORDER BY ordinals still refer to the original fields.
  const end = /^select\s+/i.exec(s)![0].length + fields.length;
  const from = s.slice(end);
  const tail = from.slice(/^\s+from\s+/i.exec(from)![0].length + tableTok.length);
  return { sql: s, withRowid: identity => `${s.slice(0, end)}\n, ${hiddenRowid(identity, alias ?? tableTok)} FROM ${identity.table}${tail}`, table: unquote(tableTok) };
}

/** Resolve the same table as an unqualified FROM (temp, main, then attachments in order).
 * table_xinfo includes generated columns, which can shadow a rowid spelling too. */
async function tableIdentity(conn: DbConnection, table: string) {
  const info = await conn.query(`WITH source AS (
    SELECT t.* FROM pragma_table_list(?) AS t JOIN pragma_database_list AS d ON d.name = t.schema
    ORDER BY t.schema = 'temp' DESC, d.seq LIMIT 1
  )
  SELECT x.name, x.hidden, x.pk, x.type, s.schema FROM source AS s, pragma_table_xinfo(s.name, s.schema) AS x
  WHERE s.type = 'table' AND s.wr = 0`, [table]);
  if (!info.rows.length) return null;
  const names = new Set(info.rows.map(([name]) => String(name).toLowerCase()));
  let id = ['rowid', '_rowid_', 'oid'].find(name => !names.has(name));
  const implicit = id !== undefined;
  if (!id) {
    // An INTEGER PRIMARY KEY alias has no PK index. The inline PRIMARY KEY DESC exception does.
    const pk = info.rows.filter(r => r[2] !== 0);
    if (pk.length !== 1 || String(pk[0][3]).toUpperCase() !== 'INTEGER') return null;
    const indexes = await conn.query("SELECT 1 FROM pragma_index_list(?, ?) WHERE origin = 'pk'", [table, pk[0][4]]);
    if (indexes.rows.length) return null;
    id = String(pk[0][0]);
  }
  const targets = new Map(info.rows.filter(r => r[1] === 0).map(([name]) => [String(name).toLowerCase(), String(name)]));
  const schema = String(info.rows[0][4]);
  // Check the spelling inside each read/write statement, under the same SQLite schema snapshot.
  // An ALTER on another connection can turn an implicit alias into an ordinary nonunique column.
  const column = `SELECT 1 FROM pragma_table_xinfo(t.name, t.schema) AS x WHERE x.name = ${quoteText(id)} COLLATE NOCASE`;
  const matches = implicit ? `NOT EXISTS (${column})` : `EXISTS (${column} AND x.pk = 1 AND upper(x.type) = 'INTEGER')
    AND NOT EXISTS (SELECT 1 FROM pragma_index_list(t.name, t.schema) AS i WHERE i.origin = 'pk')`;
  const valid = `EXISTS (SELECT 1 FROM pragma_table_list(${quoteText(table)}) AS t
    WHERE t.schema = ${quoteText(schema)} AND t.type = 'table' AND t.wr = 0 AND ${matches})`;
  return { identity: { id: quoteIdent(id), table: `${quoteIdent(schema)}.${quoteIdent(table)}`, valid }, targets };
}

const staleRow = (): VBRuntimeError => new VBRuntimeError(3167, 'The record or its row identity is no longer available. Requery the recordset.');
function exactRowid(value: DbValue | undefined): string {
  if (typeof value !== 'string') throw staleRow();
  return value;
}

// ---------------------------------------------------------------------------------------------------------------

/** Every member a Field answers (lower case). */
export const FIELD_MEMBERS: readonly string[] = ['value', 'name', 'type', 'size', 'definedsize', 'actualsize', 'originalvalue', 'underlyingvalue',
  'ordinalposition', 'sourcefield', 'sourcetable', 'dataupdatable'];
/** Every member a Fields collection answers (lower case). */
export const FIELDS_MEMBERS: readonly string[] = ['count', 'item', 'refresh', 'append'];

export class FieldObject implements VBObject {
  readonly vbTypeName = 'Field';
  readonly defaultMember = 'Value';
  constructor(private rs: RecordsetObject, readonly index: number) {}

  private get col(): Column { return this.rs.columns[this.index]; }

  hasMember(name: string): boolean { return FIELD_MEMBERS.includes(name.toLowerCase()); }

  getMember(name: string, args: VBValue[]): VBValue {
    if (args.length) throw new VBRuntimeError(450);
    const c = this.col, ado = this.rs.flavor === 'ado';
    switch (name.toLowerCase()) {
      case 'value': return this.rs.fieldValue(this.index);
      case 'name': return c.name;
      case 'type': return fieldTypeNumber(this.rs.kindOf(this.index), ado);
      case 'size': case 'definedsize': return fieldSize(c.kind, c.decl);
      case 'actualsize': { const v = this.rs.fieldValue(this.index); return v === Null ? 0 : toStr(v).length; }
      case 'originalvalue': case 'underlyingvalue': return this.rs.storedValue(this.index);
      case 'ordinalposition': return this.index;
      case 'sourcefield': return c.target ?? c.name;
      case 'sourcetable': return this.rs.table ?? '';
      case 'dataupdatable': return !this.rs.readOnly && c.target !== null;
    }
    throw new VBRuntimeError(438);
  }

  setMember(name: string, args: VBValue[], value: VBValue): void {
    if (name.toLowerCase() !== 'value') throw new VBRuntimeError(this.hasMember(name) ? 383 : 438);
    if (args.length) throw new VBRuntimeError(450);
    this.rs.setField(this.index, value);
  }

  callMethod(name: string): VBValue {
    throw new VBRuntimeError(name.toLowerCase() === 'value' ? 450 : 438);
  }
}

export class FieldsObject implements VBObject {
  readonly vbTypeName = 'Fields';
  readonly defaultMember = 'Item';
  constructor(private rs: RecordsetObject) {}
  hasMember(name: string): boolean { return ['count', 'item'].includes(name.toLowerCase()); }
  getMember(name: string, args: VBValue[]): VBValue {
    switch (name.toLowerCase()) {
      case 'count': if (args.length) throw new VBRuntimeError(450); return this.rs.columns.length;
      case 'item': if (args.length !== 1) throw new VBRuntimeError(450); return this.rs.field(args[0]);
    }
    throw new VBRuntimeError(438);
  }
  setMember(name: string, args: VBValue[], value: VBValue): void {
    if (name.toLowerCase() === 'item' && args.length === 1) { this.rs.setField(this.rs.fieldIndex(args[0]), value); return; }
    throw new VBRuntimeError(this.hasMember(name) ? 383 : 438);
  }
  callMethod(name: string, args: VBValue[]): VBValue {
    const l = name.toLowerCase();
    if (l === 'refresh') return Empty;
    if (l === 'append') {   // Append Name, Type, [DefinedSize], [Attrib]: a field of a disconnected recordset
      if (args.length < 2 || args.length > 5) throw new VBRuntimeError(450);
      this.rs.appendField(toStr(args[0]), toNumber(args[1]), given(args[2]) ? toNumber(args[2]) : 0);
      return Empty;
    }
    return this.getMember(name, args);
  }
  items(): VBObject[] { return this.rs.columns.map((_, i) => new FieldObject(this.rs, i)); }
}

// ---------------------------------------------------------------------------------------------------------------

const DAO_PROPS = ['bof', 'eof', 'recordcount', 'absoluteposition', 'bookmark', 'lastmodified', 'editmode', 'nomatch', 'fields', 'name',
  'updatable', 'type', 'percentposition'];
const ADO_PROPS = ['bof', 'eof', 'recordcount', 'absoluteposition', 'bookmark', 'editmode', 'fields', 'source', 'state', 'activeconnection',
  'cursortype', 'locktype', 'cursorlocation', 'maxrecords', 'filter', 'sort'];
const DAO_METHODS = ['movefirst', 'movelast', 'movenext', 'moveprevious', 'move', 'addnew', 'edit', 'update', 'cancelupdate', 'delete',
  'requery', 'close', 'findfirst', 'findlast', 'findnext', 'findprevious', 'getrows'];
const ADO_METHODS = ['movefirst', 'movelast', 'movenext', 'moveprevious', 'move', 'addnew', 'update', 'cancelupdate', 'delete',
  'requery', 'close', 'find', 'getrows', 'open', 'clone', 'supports'];
/** Every member the Data control's DAO Recordset answers (lower case). */
export const DAO_RECORDSET_MEMBERS: readonly string[] = [...DAO_PROPS, ...DAO_METHODS];
/** Every member an ADO Recordset answers (lower case): what the AI code check knows about `CreateObject("ADODB.Recordset")`. */
export const ADO_RECORDSET_MEMBERS: readonly string[] = [...ADO_PROPS, ...ADO_METHODS];
/** Supports: what every recordset can do, and what an updatable one can do too. */
const SUPPORTS_READ = 0x100 | 0x200 | 0x2000 | 0x4000 | 0x80000;   // adHoldRecords adMovePrevious adBookmark adApproxPosition adFind
const SUPPORTS_WRITE = 0x1000400 | 0x1000800 | 0x1008000;          // adAddNew adDelete adUpdate
const WRITABLE = new Set(['absoluteposition', 'bookmark']);

export interface RecordsetOptions {
  flavor: Flavor;
  /** Data control ReadOnly / a snapshot: no writes. */
  readOnly?: boolean;
  /** ADO CommandType: adCmdText 1, adCmdTable 2, adCmdUnknown 8. */
  commandType?: number;
  owner?: RecordsetOwner;
  /** ADO: the Connection object Recordset.ActiveConnection returns. */
  connection?: () => VBObject;
  /** Values for the SQL's `?` (ADODB.Command). */
  params?: DbValue[];
  /** ADO from code: the connection of Open's ActiveConnection (a Connection object or a connection string). */
  openConnection?: (v: VBValue) => Promise<{ conn: DbConnection; obj: VBObject }>;
}

export class RecordsetObject implements VBObject {
  readonly vbTypeName = 'Recordset';
  readonly defaultMember = 'Fields';
  readonly flavor: Flavor;
  columns: Column[] = [];
  /** Every record, in query order (shared with clones). */
  private base: Row[] = [];
  /** The records seen: `base` through Filter and Sort. */
  private rows: Row[] = [];
  /** ADO Filter (a criteria string, or adFilterNone 0) and Sort. */
  private filter: VBValue = 0;
  private sortSpec = '';
  /** Fields.Append: a disconnected recordset; its records exist only in memory. */
  private memory = false;
  /** ADO from code: the properties Open uses (and reports), and the ActiveConnection given before Open. */
  private cursorType = 3;
  private lockType: number | null = null;
  private cursorLocation = 3;
  private maxRecords = 0;
  private activeValue: VBValue = Nothing;
  /** -1 BOF, rows.length EOF. After Delete it is where the deleted record was (`deleted`). */
  private pos = -1;
  private deleted = false;
  /** 0 none, 1 Edit, 2 AddNew. */
  private editMode = 0;
  /** A new map marks a new edit. Each field assignment has its own entry, even when the value is the same. */
  private buffer = new Map<number, { value: DbValue }>();
  private noMatch = false;
  private lastModified: number | null = null;
  private closed = false;
  table: string | null = null;
  readOnly: boolean;
  private rowIdentity: RowIdentity | null = null;
  private readonly fields = new FieldsObject(this);
  owner: RecordsetOwner | undefined;
  private readonly observers = new Set<(kind: 'rows' | 'reposition') => void>();

  private constructor(private db: DbConnection | null, private src: string, private opts: RecordsetOptions) {
    this.flavor = opts.flavor;
    this.readOnly = opts.readOnly === true;
    this.owner = opts.owner;
  }

  get conn(): DbConnection {
    if (!this.db) throw new VBRuntimeError(3709);
    return this.db;
  }
  get source(): string { return this.src; }

  /** `New ADODB.Recordset`: closed until Open. */
  static unopened(opts: RecordsetOptions): RecordsetObject {
    const rs = new RecordsetObject(null, '', opts);
    rs.closed = true;
    rs.cursorType = 0;   // adOpenForwardOnly, adUseServer: ADO's defaults
    rs.cursorLocation = 2;
    return rs;
  }

  /** Runs the query of `source` (a table name or SQL). Errors are the database's (3078 table not found ...). */
  static async open(conn: DbConnection, source: string, opts: RecordsetOptions): Promise<RecordsetObject> {
    const rs = new RecordsetObject(conn, source, opts);
    await rs.load();
    return rs;
  }

  /** A closed recordset (Connection.Execute of a statement that returns no rows). */
  static closedOne(conn: DbConnection | null, opts: RecordsetOptions): RecordsetObject {
    const rs = new RecordsetObject(conn, '', opts);
    rs.closed = true;
    return rs;
  }

  private async load(): Promise<void> {
    const p = plan(this.source, this.opts.commandType);
    const params = this.opts.params ?? [];
    let res = null;
    let targets = new Map<string, string>();
    this.rowIdentity = null;
    if (p.table && p.withRowid) {
      try {
        const source = await tableIdentity(this.conn, p.table);
        if (source) {
          const result = await this.conn.query(p.withRowid(source.identity), params);
          if (result.columns.at(-1) === ROWID && result.rows.every(row => typeof row.at(-1) === 'string')) {
            res = result;
            this.rowIdentity = source.identity;
            targets = source.targets;
          }
        }
      } catch { /* Read the original source if its identity cannot be established. */ }
    }
    const writable = res !== null;
    if (!res) res = await this.conn.query(p.sql, params);
    this.table = writable ? p.table : null;
    if (!writable) this.readOnly = true;
    const count = res.columns.length - (writable ? 1 : 0);
    this.columns = res.columns.slice(0, count).map((name, i) => {
      const decl = res!.types[i] ?? '';
      return { name, decl, kind: fieldKind(decl), target: targets.get(name.toLowerCase()) ?? null };
    });
    const all = this.maxRecords > 0 ? res.rows.slice(0, this.maxRecords) : res.rows;
    this.base = all.map(r => ({ rowid: writable ? exactRowid(r[count]) : null, bm: ++bookmarkSeq, values: r.slice(0, count) }));
    this.editMode = 0;
    this.buffer = new Map();
    this.applyView(false);
  }

  // -- Filter, Sort, Clone --------------------------------------------------------------------------------------------

  /** A record's field values by name, for criteria; an unknown name is `unknown()`. */
  private fieldsOf(row: Row, unknown: (name: string) => VBRuntimeError): (name: string) => VBValue {
    return name => {
      const k = this.columns.findIndex(c => c.name.toLowerCase() === name.toLowerCase());
      if (k < 0) throw unknown(name);
      return toVB(row.values[k], this.kindOf(k));
    };
  }

  /** The records seen again from Filter and Sort; the current record stays when `keep` and it is still seen, else the first. */
  private applyView(keep: boolean): void {
    const cur = keep && this.hasCurrent ? this.rows[this.pos] : null;
    let rows = this.base;
    if (typeof this.filter === 'string' && this.filter.trim() !== '') {
      let test: ReturnType<typeof compileCriteria>;
      try { test = compileCriteria(this.filter); } catch { throw badArgs(); }
      rows = rows.filter(r => test(this.fieldsOf(r, notFound)));
    }
    rows = rows === this.base ? [...rows] : rows;
    if (this.sortSpec.trim() !== '') {
      const keys = this.sortSpec.split(',').map(part => {
        const m = /^\s*(\[[^\]]+\]|.+?)(?:\s+(asc|desc))?\s*$/i.exec(part);
        if (!m) throw badArgs();
        const name = unquote(m[1].trim()).toLowerCase();
        const i = this.columns.findIndex(c => c.name.toLowerCase() === name);
        if (i < 0) throw notFound();
        return { i, dir: m[2]?.toLowerCase() === 'desc' ? -1 : 1, kind: this.kindOf(i) };
      });
      const cmp = (a: VBValue, b: VBValue): number => {
        if (a instanceof NullT || b instanceof NullT) return (a instanceof NullT ? -1 : 0) + (b instanceof NullT ? 1 : 0);
        try { return compare(a, b, true); } catch { return toStr(a) < toStr(b) ? -1 : toStr(a) > toStr(b) ? 1 : 0; }
      };
      rows.sort((x, y) => {
        for (const k of keys) {
          const c = cmp(toVB(x.values[k.i], k.kind), toVB(y.values[k.i], k.kind));
          if (c) return c * k.dir;
        }
        return 0;
      });
    }
    this.rows = rows;
    const at = cur ? rows.indexOf(cur) : -1;
    this.pos = at >= 0 ? at : rows.length ? 0 : -1;
    this.deleted = false;
  }

  /** Filter = criteria | adFilterNone (0); Sort = "Field [ASC|DESC], ...". A pending edit is saved first; the first record is current. */
  private async setView(kind: 'filter' | 'sort', value: VBValue): Promise<void> {
    this.checkOpen();
    if (kind === 'filter') {
      if (typeof value !== 'string') {
        const n = toNumber(value);
        if (n !== 0 && n !== 3) throw badArgs();   // adFilterNone, adFilterFetchedRecords: every record
      }
      if (typeof value === 'string' && value.trim() !== '') compileCriteriaOrBad(value);
    }
    await this.settle();
    const old = [this.filter, this.sortSpec] as const;
    if (kind === 'filter') this.filter = typeof value === 'string' && value.trim() !== '' ? value : 0;
    else this.sortSpec = toStr(value);
    try { this.applyView(false); } catch (e) { [this.filter, this.sortSpec] = old; this.applyView(true); throw e; }
    this.notifyRows();
    await this.notifyAfter(ACT.bookmark, true);
  }

  /** Clone [LockType]: another current record over the same records (not filtered or sorted). */
  private cloneOf(args: VBValue[]): RecordsetObject {
    this.checkOpen();
    if (args.length > 1) throw new VBRuntimeError(450);
    const c = new RecordsetObject(this.db, this.src, { ...this.opts, owner: undefined });
    Object.assign(c, { columns: this.columns, base: this.base, table: this.table, rowIdentity: this.rowIdentity, memory: this.memory, cursorType: this.cursorType,
      lockType: this.lockType, cursorLocation: this.cursorLocation });
    c.readOnly = this.readOnly || (given(args[0]) && toNumber(args[0]) === 1);
    c.applyView(false);
    return c;
  }

  /** Fields.Append before Open: a field of a disconnected recordset. */
  appendField(name: string, type: number, size: number): void {
    if (!this.closed || this.db) throw new VBRuntimeError(3219, 'Operation is not allowed in this context.');
    if (this.columns.some(c => c.name.toLowerCase() === name.toLowerCase())) throw new VBRuntimeError(3367, 'Cannot append. An object with that name is already in the collection.');
    this.columns.push({ name, decl: size > 0 ? `VARCHAR(${size})` : '', kind: adoKind(type), target: name });
    this.memory = true;
  }

  /** ADO Open [Source], [ActiveConnection], [CursorType], [LockType], [Options]. */
  private async adoOpen(args: VBValue[]): Promise<void> {
    if (args.length > 5) throw new VBRuntimeError(450);
    if (!this.closed) throw new VBRuntimeError(3705);
    let source = args[0];
    if (isObject(source) && source.vbTypeName === 'Command') {   // Open cmd: its text and connection
      if (!given(args[1])) args[1] = source.getMember('ActiveConnection', []);
      source = source.getMember('CommandText', []);
    }
    if (given(source)) this.src = toStr(source);
    if (given(args[1])) this.activeValue = args[1];
    if (given(args[2])) this.cursorType = toNumber(args[2]);
    if (given(args[3])) this.lockType = toNumber(args[3]);
    const opt = given(args[4]) ? toNumber(args[4]) & 0x2ff : 8;
    this.opts.commandType = opt === 512 ? 2 : opt;
    this.readOnly = this.lockType === null || this.lockType === 1 || this.lockType === -1;
    this.filter = 0;
    if (this.memory && this.src === '' && this.activeValue instanceof NothingT) {
      this.base = [];
      this.applyView(false);
      this.closed = false;
      return;
    }
    if (this.activeValue instanceof NothingT || !this.opts.openConnection) throw new VBRuntimeError(3709);
    const { conn, obj } = await this.opts.openConnection(this.activeValue);
    this.db = conn;
    this.activeValue = obj;
    this.opts.connection = () => obj;
    this.memory = false;
    const keepRO = this.readOnly;
    await this.load();
    if (keepRO) this.readOnly = true;
    this.closed = false;
  }

  // -- state --------------------------------------------------------------------------------------------------------

  get isClosed(): boolean { return this.closed; }
  get recordCount(): number { return this.rows.length; }
  get position(): number { return this.pos; }
  get mode(): number { return this.editMode; }
  /** Identity of the current record or the pending AddNew buffer, for callers that await callbacks before updating. */
  get updateTarget(): number | object | null {
    if (this.closed) return null;
    if (this.editMode === 2) return this.buffer;
    return this.hasCurrent ? this.bookmarkAt(this.pos) : null;
  }
  get bof(): boolean { return this.rows.length === 0 || this.pos < 0; }
  get eof(): boolean { return this.rows.length === 0 || this.pos >= this.rows.length; }
  /** A record is current (not BOF / EOF, not deleted). */
  get hasCurrent(): boolean { return !this.deleted && this.pos >= 0 && this.pos < this.rows.length; }

  private checkOpen(): void {
    if (this.closed) throw new VBRuntimeError(this.flavor === 'ado' ? 3704 : 3420);
  }

  private current(): Row {
    this.checkOpen();
    if (this.deleted) throw new VBRuntimeError(3167);
    if (!this.hasCurrent) throw new VBRuntimeError(3021);
    return this.rows[this.pos];
  }

  /** Observe changes without taking over the owner's binding and validation events. */
  observe(change: (kind: 'rows' | 'reposition') => void): () => void {
    this.observers.add(change);
    return () => { this.observers.delete(change); };
  }

  private notifyRows(): void {
    this.owner?.rowsChanged(this);
    for (const change of this.observers) change('rows');
  }

  private async notifyAfter(action: number, moved: boolean): Promise<void> {
    await this.owner?.after(this, action, moved);
    for (const change of this.observers) change('reposition');
  }

  /** The values of every record as VB values (DataGrid, DataList), in record order. */
  rowValues(): VBValue[][] {
    const kinds = this.columns.map((_, i) => this.kindOf(i));
    return this.rows.map(r => r.values.map((v, i) => toVB(v, kinds[i])));
  }

  /** The kind of a column; an expression column takes it from its first value. */
  kindOf(i: number): FieldKind {
    const c = this.columns[i];
    if (c.kind !== 'variant') return c.kind;
    const v = this.rows.find(r => r.values[i] !== null)?.values[i];
    return typeof v === 'number' ? (Number.isInteger(v) ? 'long' : 'double') : typeof v === 'object' && v !== null ? 'binary' : c.kind;
  }

  // -- fields -------------------------------------------------------------------------------------------------------

  fieldIndex(key: VBValue): number {
    this.checkOpen();
    if (typeof key === 'string') {
      const l = key.toLowerCase();
      const i = this.columns.findIndex(c => c.name.toLowerCase() === l);
      if (i < 0) throw new VBRuntimeError(3265);
      return i;
    }
    const i = toNumber(key);
    if (!Number.isInteger(i) || i < 0 || i >= this.columns.length) throw new VBRuntimeError(3265);
    return i;
  }

  field(key: VBValue): FieldObject { return new FieldObject(this, this.fieldIndex(key)); }

  /** The field's value: the edit buffer during Edit / AddNew, else the current record (3021 when there is none). */
  fieldValue(i: number): VBValue {
    this.checkOpen();
    const pending = this.buffer.get(i);
    if (this.editMode === 2) return pending ? toVB(pending.value, this.columns[i].kind) : Null;
    const r = this.current();
    return toVB(pending ? pending.value : r.values[i], this.kindOf(i));
  }

  /** The value as stored (Field.OriginalValue). */
  storedValue(i: number): VBValue {
    if (this.editMode === 2) return Null;
    return toVB(this.current().values[i], this.kindOf(i));
  }

  private checkWritable(i?: number): void {
    this.checkOpen();
    if (this.readOnly || (!this.table && !this.memory)) throw new VBRuntimeError(this.flavor === 'ado' && this.opts.openConnection ? 3251 : 3027,
      this.flavor === 'ado' && this.opts.openConnection ? 'Current Recordset does not support updating. This may be a limitation of the provider, or of the selected locktype.' : undefined);
    if (i !== undefined && this.columns[i].target === null) throw new VBRuntimeError(3164);
  }

  /** The fields (by name) can be written: the recordset is updatable and each one is a column of its table. */
  canWrite(names: string[]): boolean {
    if (this.closed || this.readOnly || (!this.table && !this.memory)) return false;
    return names.every(n => {   // an unknown name is left to setValues (3265)
      const c = this.columns.find(col => col.name.toLowerCase() === n.toLowerCase());
      return c === undefined || c.target !== null;
    });
  }

  /** Field.Value = v. DAO needs Edit / AddNew first (3020); ADO starts the edit. */
  setField(i: number, value: VBValue): void {
    this.checkWritable(i);
    if (this.editMode === 0) {
      if (this.flavor === 'dao') throw new VBRuntimeError(3020);
      this.current();
      this.editMode = 1;
    }
    this.buffer.set(i, { value: toDb(value, this.columns[i].kind) });
  }

  /** Values by field name into the edit buffer, starting an Edit when none is in progress (the bound controls' changes). */
  setValues(values: Map<string, VBValue>): void {
    if (!values.size) return;
    this.checkWritable();
    if (this.editMode === 0) { this.current(); this.editMode = 1; }
    for (const [name, v] of values) {
      const i = this.columns.findIndex(c => c.name.toLowerCase() === name.toLowerCase());
      if (i < 0) throw new VBRuntimeError(3265);
      if (this.columns[i].target === null) throw new VBRuntimeError(3164);
      this.buffer.set(i, { value: toDb(v, this.columns[i].kind) });
    }
  }

  /** Stages a cell for DataGrid callbacks, which may abandon the edit after code has changed the cursor or binding. */
  stageCell(name: string, value: VBValue): { isPending(): boolean; undo(): void } {
    const buffer = this.buffer, wasEditing = this.editMode !== 0;
    const field = this.columns.findIndex(c => c.name.toLowerCase() === name.toLowerCase());
    const previous = buffer.get(field);
    this.setValues(new Map([[name, value]]));
    const staged = buffer.get(field);
    const isPending = () => this.buffer === buffer;
    return {
      isPending,
      undo: () => {
        if (!isPending() || buffer.get(field) !== staged) return;
        if (previous === undefined) buffer.delete(field); else buffer.set(field, previous);
        if (!wasEditing && buffer.size === 0) this.editMode = 0;
      },
    };
  }

  /** setValues, then the record is saved (a move with changed bound controls, Data1.UpdateRecord). */
  async writeValues(values: Map<string, VBValue>): Promise<void> {
    this.setValues(values);
    if (this.editMode !== 0) await this.commit();
  }

  // -- writing ------------------------------------------------------------------------------------------------------

  /** The record as stored, read again by its rowid, in this recordset's column order. */
  private async refetch(rowid: string, returned: DbQueryResult, old: DbValue[] | null): Promise<DbValue[]> {
    const { table, id, valid } = this.rowIdentity!;
    // RETURNING captured the row before any AFTER triggers. Prefer the current row if still identifiable.
    const refreshed = await this.conn.query(`SELECT * FROM ${table} WHERE ${id} = ? AND ${valid}`, [rowid]).catch(() => null);
    const row = refreshed?.rows[0] ?? returned.rows[0].slice(1);
    const columns = refreshed?.rows.length ? refreshed.columns : returned.columns.slice(1);
    return this.columns.map((c, i) => {
      if (c.target === null) return old?.[i] ?? null;
      const k = columns.findIndex(n => n.toLowerCase() === c.target!.toLowerCase());
      return k >= 0 ? row[k] : old?.[i] ?? null;
    });
  }

  /** Writes the edit buffer: INSERT for AddNew, UPDATE of the changed fields for Edit. The edit stays when it fails. */
  private async commit(): Promise<void> {
    const entries = Array.from(this.buffer, ([i, entry]): [number, DbValue] => [i, entry.value]);
    if (this.memory) this.commitMemory(entries);
    else await this.commitSql(entries);
    this.editMode = 0;
    this.buffer = new Map();
    this.notifyRows();
  }

  /** A disconnected recordset: the record changes only in memory. */
  private commitMemory(entries: [number, DbValue][]): void {
    if (this.editMode === 2) {
      const values: DbValue[] = this.columns.map(() => null);
      for (const [i, v] of entries) values[i] = v;
      this.addRow({ rowid: null, bm: ++bookmarkSeq, values });
    } else if (this.editMode === 1) {
      const row = this.current();
      row.values = [...row.values];
      for (const [i, v] of entries) row.values[i] = v;
      this.lastModified = row.bm;
    }
  }

  /** A new record: in the records and the view; ADO makes it current (DAO keeps the current one unless at EOF / empty). */
  private addRow(row: Row): void {
    this.base.push(row);
    this.rows.push(row);
    this.lastModified = row.bm;
    if (this.flavor === 'ado' || this.pos < 0 || this.pos === this.rows.length - 1) { this.pos = this.rows.length - 1; this.deleted = false; }
  }

  private async commitSql(entries: [number, DbValue][]): Promise<void> {
    const { table, id, valid } = this.rowIdentity!;
    const returning = `RETURNING CAST(${id} AS TEXT), *`;
    if (this.editMode === 2) {
      // Inserting NULL into the rowid assigns a new id while all declared fields take their defaults.
      const fields = entries.length ? entries.map(([i]) => quoteIdent(this.columns[i].target!)).join(', ') : id;
      const values = entries.length ? entries.map(() => '?').join(', ') : 'NULL';
      const sql = `INSERT INTO ${table} (${fields}) SELECT ${values} WHERE ${valid}`;
      const result = await this.conn.query(`${sql} ${returning}`, entries.map(([, v]) => v));
      const rowid = exactRowid(result.rows[0]?.[0]);
      this.addRow({ rowid, bm: ++bookmarkSeq, values: await this.refetch(rowid, result, null) });
    } else if (this.editMode === 1) {
      const row = this.current();
      const changed = entries.filter(([i, v]) => !sameDb(row.values[i], v));
      if (changed.length) {
        const result = await this.conn.query(`UPDATE ${table} SET ${changed.map(([i]) => `${quoteIdent(this.columns[i].target!)} = ?`).join(', ')} WHERE ${id} = ? AND ${valid} ${returning}`,
          [...changed.map(([, v]) => v), row.rowid]);
        // SQLite aliases an INTEGER PRIMARY KEY to rowid, so editing that field can move the row.
        row.rowid = exactRowid(result.rows[0]?.[0]);
        row.values = await this.refetch(row.rowid, result, row.values);
      }
      this.lastModified = row.bm;
    }
  }

  /** Before a move: ADO saves an edit in progress, DAO drops it. A new record nothing was put in is dropped (no blank row). */
  private async settle(): Promise<void> {
    if (this.editMode === 0) return;
    if (this.flavor === 'ado' && !this.dropEmptyAdd()) await this.commit();
    else { this.editMode = 0; this.buffer = new Map(); }
  }

  /** AddNew without a value set: the new record is dropped (true), as VB6 does on a move or an Unload. */
  dropEmptyAdd(): boolean {
    if (this.editMode !== 2 || this.buffer.size > 0) return false;
    this.editMode = 0;
    return true;
  }

  // -- moving -------------------------------------------------------------------------------------------------------

  /** Moves to the record `target()` gives (it is worked out after the owner's Validate and the saving of an edit). */
  private async moveTo(action: number, target: () => number): Promise<void> {
    this.checkOpen();
    if (this.editMode === 0) target();   // 3021 before any event
    if (this.owner && !(await this.owner.before(this, action))) return;
    await this.settle();
    const p = target();
    this.pos = Math.max(-1, Math.min(this.rows.length, p));
    this.deleted = false;
    await this.notifyAfter(action, true);
  }

  /** After Delete the next record is the one that took the deleted one's place. */
  private nextPos(): number {
    if (this.deleted) return this.pos;
    if (this.eof) throw new VBRuntimeError(3021);
    return this.pos + 1;
  }
  private prevPos(): number {
    if (!this.deleted && this.bof) throw new VBRuntimeError(3021);
    return this.pos - 1;
  }
  private endPos(last: boolean): number {
    if (this.rows.length === 0) throw new VBRuntimeError(3021);
    return last ? this.rows.length - 1 : 0;
  }

  /** Move n [, start]: from the current record (ADO Start: adBookmarkFirst 1, adBookmarkLast 2, or a bookmark). */
  private movePos(n: number, start: VBValue | undefined): number {
    let from = this.pos;
    if (start !== undefined && start !== Empty) {
      const s = toNumber(start);
      if (this.flavor === 'ado' && s === 1) from = 0;
      else if (this.flavor === 'ado' && s === 2) from = this.rows.length - 1;
      else if (!(this.flavor === 'ado' && s === 0)) from = this.indexOfBookmark(start);
    } else {
      if (n > 0 && this.eof) throw new VBRuntimeError(3021);
      if (n < 0 && this.bof) throw new VBRuntimeError(3021);
      if (n === 0) this.current();
    }
    return from + n;
  }

  private indexOfBookmark(bm: VBValue): number {
    const n = toNumber(bm);
    const i = this.rows.findIndex(r => r.bm === n);
    if (i < 0) throw new VBRuntimeError(3159);
    return i;
  }

  // -- finding ------------------------------------------------------------------------------------------------------

  /** The first record from `from` in `step` direction that matches; -1 when none does. */
  private search(criteria: string, from: number, step: 1 | -1): number {
    const test = compileCriteria(criteria);
    for (let i = from; i >= 0 && i < this.rows.length; i += step) {
      const field = this.fieldsOf(this.rows[i], name =>
        new VBRuntimeError(3070, `The database engine does not recognize '${name}' as a valid field name or expression.`));
      if (test(field)) return i;
    }
    return -1;
  }

  /** DAO FindFirst / FindLast / FindNext / FindPrevious: NoMatch, and the current record stays when nothing matches. */
  private async daoFind(kind: string, criteria: string): Promise<void> {
    this.checkOpen();
    if (this.rows.length === 0) { this.noMatch = true; return; }
    const cur = this.pos;
    const [from, step]: [number, 1 | -1] = kind === 'findfirst' ? [0, 1] : kind === 'findlast' ? [this.rows.length - 1, -1]
      : kind === 'findnext' ? [this.deleted ? cur : cur + 1, 1] : [cur - 1, -1];
    const i = this.search(criteria, Math.max(0, Math.min(from, this.rows.length)), step);
    this.noMatch = i < 0;
    if (i >= 0) await this.moveTo(ACT.find, () => i);
  }

  /** ADO Find criteria, [SkipRows], [SearchDirection], [Start]: from the current record; EOF (or BOF backwards) when nothing matches. */
  private async adoFind(args: VBValue[]): Promise<void> {
    this.checkOpen();
    const criteria = toStr(args[0]);
    const skip = args[1] !== undefined && args[1] !== Empty ? toNumber(args[1]) : 0;
    const dir: 1 | -1 = args[2] !== undefined && args[2] !== Empty && toNumber(args[2]) === -1 ? -1 : 1;
    let from = this.pos;
    if (args[3] !== undefined && args[3] !== Empty) {
      const s = toNumber(args[3]);
      from = s === 1 ? 0 : s === 2 ? this.rows.length - 1 : s === 0 ? this.pos : this.indexOfBookmark(args[3]);
    } else {
      if (dir === 1 ? this.eof && !this.deleted : this.bof) throw new VBRuntimeError(3021);
      if (dir === 1 && from < 0) from = 0;
    }
    from += skip * dir;
    const i = this.search(criteria, from, dir);
    await this.moveTo(ACT.find, () => (i >= 0 ? i : dir === 1 ? this.rows.length : -1));
  }

  // -- VBObject -----------------------------------------------------------------------------------------------------

  hasMember(name: string): boolean {
    return (this.flavor === 'ado' ? ADO_PROPS : DAO_PROPS).includes(name.toLowerCase());
  }

  private isMethod(l: string): boolean { return (this.flavor === 'ado' ? ADO_METHODS : DAO_METHODS).includes(l); }

  getMember(name: string, args: VBValue[]): VBValue {
    const l = name.toLowerCase();
    if (this.isMethod(l)) return this.callMethod(name, args) as VBValue;
    if (!this.hasMember(l)) throw new VBRuntimeError(438);
    if (l === 'fields') {
      if (!args.length) return this.fields;   // also closed (Fields.Append, Count 0)
      this.checkOpen();
      return args.length === 1 ? this.field(args[0]) : (() => { throw new VBRuntimeError(450); })();
    }
    if (args.length) throw new VBRuntimeError(450);
    switch (l) {
      case 'state': return this.closed ? 0 : 1;
      case 'activeconnection': return this.opts.connection?.() ?? this.activeValue;
      case 'source': case 'name': return this.source;
      case 'filter': return this.filter;
      case 'sort': return this.sortSpec;
      case 'cursortype': return this.cursorType;
      case 'locktype': return this.lockType ?? (this.readOnly ? 1 : 3);   // adLockReadOnly / adLockOptimistic
      case 'cursorlocation': return this.cursorLocation;
      case 'maxrecords': return this.maxRecords;
    }
    this.checkOpen();
    const ado = this.flavor === 'ado';
    switch (l) {
      case 'bof': return this.bof;
      case 'eof': return this.eof;
      case 'recordcount': return this.rows.length;
      case 'absoluteposition':
        if (ado) return this.rows.length === 0 ? -1 : this.bof ? -2 : this.eof ? -3 : this.pos + 1;
        return this.hasCurrent ? this.pos : -1;
      case 'percentposition': return this.hasCurrent && this.rows.length ? ((this.pos + 1) / this.rows.length) * 100 : 0;
      case 'bookmark': return this.current().bm;
      case 'lastmodified':
        if (this.lastModified === null) throw new VBRuntimeError(3021);
        return this.lastModified;
      case 'editmode': return this.editMode;
      case 'nomatch': return this.noMatch;
      case 'updatable': return !this.readOnly && this.table !== null;
      case 'type': return this.readOnly ? 4 : 2;   // dbOpenSnapshot / dbOpenDynaset
    }
    throw new VBRuntimeError(438);
  }

  setMember(name: string, args: VBValue[], value: VBValue): void | Promise<void> {
    const l = name.toLowerCase();
    if (l === 'fields' && args.length === 1) { this.setField(this.fieldIndex(args[0]), value); return; }
    if (!this.hasMember(l)) throw new VBRuntimeError(438);
    if (args.length) throw new VBRuntimeError(450);
    switch (l) {
      case 'filter': case 'sort': return this.setView(l, value);
      case 'activeconnection':
        if (!this.closed) throw new VBRuntimeError(3705);
        this.activeValue = value;
        return;
      case 'source': case 'cursortype': case 'locktype': case 'cursorlocation':
        if (!this.closed) throw new VBRuntimeError(3705);
        if (l === 'source') this.src = toStr(value);
        else if (l === 'cursortype') this.cursorType = toNumber(value);
        else if (l === 'locktype') this.lockType = toNumber(value);
        else this.cursorLocation = toNumber(value);
        return;
      case 'maxrecords': this.maxRecords = toNumber(value); return;
    }
    if (!WRITABLE.has(l)) throw new VBRuntimeError(383);
    this.checkOpen();
    if (l === 'bookmark') { const i = this.indexOfBookmark(value); return this.moveTo(ACT.bookmark, () => i); }
    const n = toNumber(value) - (this.flavor === 'ado' ? 1 : 0);
    if (!Number.isInteger(n) || n < 0 || n >= this.rows.length) throw new VBRuntimeError(3001, 'Invalid argument.');
    return this.moveTo(ACT.bookmark, () => n);
  }

  callMethod(name: string, args: VBValue[], _refs?: (OutSlot | undefined)[]): VBValue | Promise<VBValue> {
    const l = name.toLowerCase();
    if (!this.isMethod(l)) {
      if (this.hasMember(l)) return this.getMember(name, args);
      throw new VBRuntimeError(438);
    }
    const done = (p: Promise<void>): Promise<VBValue> => p.then(() => Empty);
    switch (l) {
      case 'movefirst': return done(this.moveTo(ACT.moveFirst, () => this.endPos(false)));
      case 'movelast': return done(this.moveTo(ACT.moveLast, () => this.endPos(true)));
      case 'movenext': return done(this.moveTo(ACT.moveNext, () => this.nextPos()));
      case 'moveprevious': return done(this.moveTo(ACT.movePrevious, () => this.prevPos()));
      case 'move': {
        if (args.length < 1 || args.length > 2) throw new VBRuntimeError(450);
        const n = toNumber(coerce(args[0], 'Long'));
        return done(this.moveTo(ACT.bookmark, () => this.movePos(n, args[1])));
      }
      case 'addnew': {   // AddNew [FieldList, Values]: with values the new record is posted at once
        if (args.length > 2) throw new VBRuntimeError(450);
        if (args[0] === undefined) return done(this.addNew());
        const fields = this.fieldList(args);
        return done(this.addNew().then(() => { this.assign(fields); return this.update(); }));
      }
      case 'edit': {
        this.checkWritable();
        this.current();
        this.editMode = 1;
        this.buffer = new Map();
        return Empty;
      }
      case 'update': {   // Update [Fields, Values]
        if (args.length > 2) throw new VBRuntimeError(450);
        if (args[0] !== undefined) this.assign(this.fieldList(args));
        return done(this.update());
      }
      case 'cancelupdate': return done(this.cancelUpdate());
      case 'delete': return done(this.deleteCurrent());
      case 'requery': return done(this.requery());
      case 'close': return done(this.close());
      case 'findfirst': case 'findlast': case 'findnext': case 'findprevious':
        if (args.length !== 1) throw new VBRuntimeError(450);
        return done(this.daoFind(l, toStr(args[0])));
      case 'find':
        if (args.length < 1 || args.length > 4) throw new VBRuntimeError(450);
        return done(this.adoFind(args));
      case 'getrows': return this.getRows(args);
      case 'open': return done(this.adoOpen(args));
      case 'clone': return this.cloneOf(args);
      case 'supports': {
        if (args.length !== 1) throw new VBRuntimeError(450);
        this.checkOpen();
        const n = toNumber(args[0]), can = SUPPORTS_READ | (this.canWrite([]) ? SUPPORTS_WRITE : 0);
        return n !== 0 && (n & ~can) === 0;
      }
    }
    throw new VBRuntimeError(438);
  }

  /** GetRows [Rows]: the next Rows records (all that are left) from the current one as a Variant array (field, record); the
   *  record after them becomes current. 3021 at EOF. */
  private async getRows(args: VBValue[]): Promise<VBValue> {
    this.checkOpen();
    if (args.length > 1) throw new VBRuntimeError(450);
    if (!this.hasCurrent) throw new VBRuntimeError(3021);
    const want = args.length && args[0] !== Empty ? toNumber(coerce(args[0], 'Long')) : -1;
    const from = this.pos, n = Math.max(0, Math.min(want < 0 ? Infinity : want, this.rows.length - from));
    if (n === 0) throw new VBRuntimeError(3021);
    const out = new VBArray('Variant', [[0, this.columns.length - 1], [0, n - 1]]);
    const kinds = this.columns.map((_, i) => this.kindOf(i));
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < kinds.length; c++) out.set([c, r], toVB(this.rows[from + r].values[c], kinds[c]));
    }
    await this.moveTo(ACT.bookmark, () => from + n);
    return out;
  }

  /** AddNew / Update's FieldList and Values: one name (or index) and value, or two arrays of the same length (else 3001). */
  private fieldList(args: VBValue[]): [VBValue, VBValue][] {
    const [names, values] = args;
    if (values === undefined) throw new VBRuntimeError(450);
    if (!(names instanceof VBArray)) return [[names, values]];
    const items = (a: VBArray): VBValue[] => (a.bounds.length === 1 ? a.values() : []);
    const n = items(names);
    const v = values instanceof VBArray ? items(values) : [];
    if (!(values instanceof VBArray) || n.length !== v.length || names.bounds.length !== 1)
      throw new VBRuntimeError(3001, 'Arguments are of the wrong type, are out of acceptable range, or are in conflict with one another.');
    return n.map((x, i) => [x, v[i]]);
  }

  private assign(fields: [VBValue, VBValue][]): void {
    for (const [name, value] of fields) this.setField(this.fieldIndex(name), value);
  }

  private async addNew(): Promise<void> {
    this.checkWritable();
    if (this.owner && !(await this.owner.before(this, ACT.addNew))) return;
    await this.settle();
    this.editMode = 2;
    this.buffer = new Map();
    await this.notifyAfter(ACT.addNew, true);
  }

  private async update(stillCurrent?: () => boolean): Promise<void> {
    this.checkOpen();
    const allowed = !this.owner || await this.owner.before(this, ACT.update);
    if (stillCurrent && !stillCurrent()) return;
    if (!allowed) return;
    if (this.editMode === 0) {
      if (this.flavor === 'dao') throw new VBRuntimeError(3020);
      return;
    }
    const added = this.editMode === 2;
    await this.commit();
    await this.notifyAfter(ACT.update, added);
  }

  private async cancelUpdate(): Promise<void> {
    this.checkOpen();
    if (this.editMode === 0) {
      if (this.flavor === 'dao') throw new VBRuntimeError(3020);
      return;
    }
    const added = this.editMode === 2;
    this.editMode = 0;
    this.buffer = new Map();
    await this.notifyAfter(ACT.cancel, added);
  }

  private async deleteCurrent(): Promise<void> {
    this.checkWritable();
    const row = this.current();
    if (this.owner && !(await this.owner.before(this, ACT.delete))) return;
    if (!this.memory) {
      const { table, id, valid } = this.rowIdentity!;
      const result = await this.conn.execute(`DELETE FROM ${table} WHERE ${id} = ? AND ${valid}`, [row.rowid]);
      if (!result.rowsAffected) throw staleRow();
    }
    this.editMode = 0;
    this.buffer = new Map();
    const b = this.base.indexOf(row);
    if (b >= 0) this.base.splice(b, 1);
    const i = this.rows.indexOf(row);
    if (i >= 0) { this.rows.splice(i, 1); this.pos = i; }
    this.deleted = true;
    this.notifyRows();
    await this.notifyAfter(ACT.delete, false);
  }

  /** The query again: the first record is current. */
  async requery(): Promise<void> {
    this.checkOpen();
    if (this.memory) return;
    await this.load();
    this.notifyRows();
    await this.notifyAfter(ACT.cancel, true);
  }

  async close(): Promise<void> {
    if (this.closed) { if (this.flavor === 'ado') throw new VBRuntimeError(3704); return; }
    if (this.owner && !(await this.owner.before(this, ACT.close))) return;
    this.closed = true;
    this.editMode = 0;
    this.buffer = new Map();
    this.rows = [];
    this.base = [];
    this.notifyRows();
  }

  /** Moves for the owner's own buttons and the DataGrid (the same events as code). */
  move(kind: 'first' | 'previous' | 'next' | 'last' | 'to', at = 0): Promise<void> {
    switch (kind) {
      case 'first': return this.moveTo(ACT.moveFirst, () => this.endPos(false));
      case 'last': return this.moveTo(ACT.moveLast, () => this.endPos(true));
      case 'next': return this.moveTo(ACT.moveNext, () => this.nextPos());
      case 'previous': return this.moveTo(ACT.movePrevious, () => this.prevPos());
      case 'to': return this.moveTo(ACT.bookmark, () => at);
    }
  }
  startAddNew(): Promise<void> { return this.addNew(); }
  saveEdit(stillCurrent?: () => boolean): Promise<void> { return this.update(stillCurrent); }
  remove(): Promise<void> { return this.deleteCurrent(); }
  /** Bookmark of record i (0-based). */
  bookmarkAt(i: number): number { return this.rows[i]?.bm ?? 0; }
}
