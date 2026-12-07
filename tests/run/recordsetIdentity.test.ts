import { expect, test } from 'vitest';
import { DbSession } from '../../src/run/data/dbSession';
import { DataGridControl } from '../../src/run/data/dataGrid';
import { RecordsetObject } from '../../src/run/data/recordset';
import { Null, VBArray } from '../../src/lang/values';
import { FakeDb } from './fakeDb';

// SQLite 3.54 disallows adding a column named rowid with ALTER TABLE.
// Rebuild the table as a migration would, keeping its physical IDs and adding a shadow column.
const shadowRowid = `
  BEGIN;
  ALTER TABLE T RENAME TO previous_T;
  CREATE TABLE T (Name, rowid INTEGER DEFAULT 2);
  INSERT INTO T (_rowid_, Name) SELECT rowid, Name FROM previous_T;
  DROP TABLE previous_T;
  COMMIT;
`;

async function open(setup: string, source: string, db = new FakeDb()) {
  const sqlite = db.db('test.db');
  sqlite.exec(setup);
  const conn = await new DbSession(db).connect('test.db');
  const rs = await RecordsetObject.open(conn, source, { flavor: 'ado' });
  return { rs, sqlite };
}

test('standalone DataGrid bindings unsubscribe, including after rebinding the same recordset', async () => {
  const { rs } = await open("CREATE TABLE T (Name TEXT); INSERT INTO T VALUES ('Ann'), ('Bob')", 'T');
  let positionChanges = 0;
  let rowChanges = 0;
  const grid = new DataGridControl({
    props: {}, name: 'DataGrid1', source: () => null,
    send: patch => { if ('GridRows' in patch) rowChanges++; else if ('GridRow' in patch) positionChanges++; },
    raise: async () => {}, msgBox: async () => 0,
  });
  for (let i = 0; i < 20; i++) {
    grid.bindRecordset(rs);
    grid.bindRecordset(rs);
    grid.bindRecordset(null);
  }
  grid.bindRecordset(rs);
  positionChanges = rowChanges = 0;
  await rs.callMethod('MoveNext', []);
  await rs.setMember('Filter', [], "Name = 'Ann'");
  expect([positionChanges, rowChanges]).toEqual([2, 1]);
  grid.dispose();
  await rs.callMethod('MoveFirst', []);
  await rs.setMember('Filter', [], 0);
  expect([positionChanges, rowChanges]).toEqual([2, 1]);
});

test('bulk recordset reads infer each untyped column once per operation', async () => {
  const { rs } = await open('CREATE TABLE T (id INTEGER); INSERT INTO T VALUES (1), (2), (3)',
    'SELECT NULL AS OptionalValue, id + 0 AS Computed FROM T');
  const actualKind = rs.kindOf.bind(rs);
  let calls = 0;
  rs.kindOf = index => { calls++; return actualKind(index); };
  expect(rs.rowValues()).toEqual([[Null, 1], [Null, 2], [Null, 3]]);
  expect(calls).toBe(2);
  calls = 0;
  const rows = await rs.callMethod('GetRows', []) as VBArray;
  expect([rows.get([0, 0]), rows.get([1, 2])]).toEqual([Null, 3]);
  expect(calls).toBe(2);
});

test('editing and deleting a selected 64-bit rowid leaves its neighbor intact', async () => {
  const { rs, sqlite } = await open(`
    CREATE TABLE T (ID INTEGER PRIMARY KEY, Name TEXT);
    INSERT INTO T VALUES (9007199254740992, 'neighbor'), (9007199254740993, 'selected');
  `, 'SELECT Name FROM T WHERE ID = 9007199254740993');
  await rs.callMethod('Update', ['Name', 'replacement']);
  const names = () => sqlite.prepare('SELECT Name FROM T ORDER BY ID').all();
  expect(names()).toEqual([{ Name: 'neighbor' }, { Name: 'replacement' }]);
  expect(rs.fieldValue(0)).toBe('replacement');
  await rs.remove();
  expect(names()).toEqual([{ Name: 'neighbor' }]);
});

test('AddNew refetches its generated 64-bit rowid and subsequent edits and deletes use it', async () => {
  const { rs, sqlite } = await open(`
    CREATE TABLE T (ID INTEGER PRIMARY KEY, Name TEXT);
    INSERT INTO T VALUES (9007199254740992, 'neighbor');
  `, 'SELECT Name FROM T');
  await rs.callMethod('AddNew', ['Name', 'added']);
  expect(rs.fieldValue(0)).toBe('added');
  await rs.callMethod('Update', ['Name', 'edited']);
  expect(sqlite.prepare('SELECT Name FROM T ORDER BY ID').all()).toEqual([{ Name: 'neighbor' }, { Name: 'edited' }]);
  await rs.remove();
  expect(sqlite.prepare('SELECT Name FROM T').all()).toEqual([{ Name: 'neighbor' }]);
});

test('the hidden identity preserves projected fields, line comments and ORDER BY ordinal', async () => {
  const { rs } = await open("CREATE TABLE T (Name); INSERT INTO T VALUES ('Z'), ('A')",
    'SELECT Name -- display name\n FROM T ORDER BY 1 LIMIT 1');
  expect(rs.columns.map(c => c.name)).toEqual(['Name']);
  expect(rs.fieldValue(0)).toBe('A');
  expect(rs.canWrite(['Name'])).toBe(true);
});

test('a newly created temp table cannot redirect writes from an open main-table recordset', async () => {
  const { rs, sqlite } = await open("CREATE TABLE T (Name); INSERT INTO T VALUES ('main')", 'T');
  sqlite.exec("CREATE TEMP TABLE T (Name); INSERT INTO temp.T VALUES ('temp')");
  await rs.callMethod('Update', ['Name', 'edited']);
  expect(rs.fieldValue(0)).toBe('edited');
  await rs.callMethod('AddNew', ['Name', 'added']);
  await rs.remove();
  expect(sqlite.prepare('SELECT Name FROM main.T').all()).toEqual([{ Name: 'edited' }]);
  expect(sqlite.prepare('SELECT Name FROM temp.T').all()).toEqual([{ Name: 'temp' }]);
});

test.each(['Update', 'Delete', 'AddNew', 'default AddNew'])('stale rowid rejects %s after another connection shadows the name', async operation => {
  const { rs, sqlite } = await open("CREATE TABLE T (Name); INSERT INTO T VALUES ('neighbor'), ('selected')",
    'SELECT Name FROM T WHERE rowid = 2', new FakeDb({ separate: true }));
  sqlite.exec(shadowRowid);
  const names = () => sqlite.prepare('SELECT Name FROM T ORDER BY _rowid_').all();
  if (operation === 'default AddNew') await rs.startAddNew();
  const write = operation === 'Delete' ? rs.remove() : operation === 'default AddNew' ? rs.saveEdit()
    : rs.callMethod(operation, ['Name', 'replacement']);
  await expect(write).rejects.toThrow(/requery/i);
  expect(names()).toEqual([{ Name: 'neighbor' }, { Name: 'selected' }]);
});

test('an unrelated change to the selected table preserves writes and default inserts', async () => {
  const { rs, sqlite } = await open("CREATE TABLE T (Name TEXT DEFAULT 'new'); INSERT INTO T VALUES ('selected')", 'T');
  sqlite.exec('ALTER TABLE T ADD COLUMN unrelated INTEGER');
  await rs.callMethod('Update', ['Name', 'edited']);
  await rs.startAddNew();
  await rs.saveEdit();
  expect(rs.fieldValue(0)).toBe('new');
  expect(sqlite.prepare('SELECT Name FROM T ORDER BY rowid').all()).toEqual([{ Name: 'edited' }, { Name: 'new' }]);
});

test('a schema change between an update and its refetch preserves the returned record', async () => {
  const db = new FakeDb();
  const { rs, sqlite } = await open("CREATE TABLE T (Name); INSERT INTO T VALUES ('neighbor'), ('selected')",
    'SELECT Name FROM T WHERE rowid = 2', db);
  const query = db.dbQuery.bind(db);
  db.dbQuery = async (id, sql, params) => {
    const result = await query(id, sql, params);
    if (sql.startsWith('UPDATE ')) sqlite.exec(shadowRowid);
    return result;
  };
  await rs.callMethod('Update', ['Name', 'edited']);
  expect(rs.fieldValue(0)).toBe('edited');
  expect(sqlite.prepare('SELECT Name FROM T ORDER BY _rowid_').all()).toEqual([{ Name: 'neighbor' }, { Name: 'edited' }]);
});

test.each([
  ['rowid', 'rowid INTEGER'],
  ['rowid and generated _rowid_', 'rowid INTEGER, _rowid_ INTEGER GENERATED ALWAYS AS (rowid)'],
  ['all aliases with an INTEGER PRIMARY KEY', 'rowid INTEGER, _rowid_ INTEGER DEFAULT 7, oid INTEGER DEFAULT 7'],
])('recordset writes target one record when %s is declared', async (_, columns) => {
  const { rs, sqlite } = await open(`
    CREATE TABLE T (id INTEGER PRIMARY KEY, ${columns}, Name TEXT);
    INSERT INTO T (id, rowid, Name) VALUES (1, 7, 'neighbor'), (2, 7, 'selected');
  `, 'SELECT t.Name FROM T AS t WHERE id = 2');
  await rs.callMethod('Update', ['Name', 'replacement']);
  expect(rs.fieldValue(0)).toBe('replacement');
  expect(sqlite.prepare('SELECT Name FROM T ORDER BY id').all()).toEqual([{ Name: 'neighbor' }, { Name: 'replacement' }]);
  await rs.remove();
  expect(sqlite.prepare('SELECT Name FROM T').all()).toEqual([{ Name: 'neighbor' }]);
});

test.each([
  'CREATE TABLE T (rowid, _rowid_, oid, Name)',
  'CREATE TABLE T (rowid, _rowid_, oid, id INTEGER PRIMARY KEY DESC, Name)',
  'CREATE TABLE T (rowid, _rowid_, oid, id INTEGER, Name, PRIMARY KEY (id, Name))',
  'CREATE TABLE T (rowid, Name TEXT PRIMARY KEY) WITHOUT ROWID',
  'CREATE TABLE Base (rowid, Name); CREATE VIEW T AS SELECT * FROM Base',
])('sources without an accessible SQLite row identity remain readable: %s', async setup => {
  const { rs } = await open(setup, 'T');
  expect(rs.columns.map(c => c.name)).toContain('Name');
  expect(rs.canWrite([])).toBe(false);
  await expect(rs.startAddNew()).rejects.toMatchObject({ number: 3027 });
});
