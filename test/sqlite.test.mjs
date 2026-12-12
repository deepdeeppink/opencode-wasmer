import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync, ready } from '../guest/sqlite.cjs'

test('OpenCode SQLite shim supports transactions, savepoints and bindings', async (t) => {
  await ready
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec('CREATE TABLE files (id INTEGER PRIMARY KEY, label TEXT UNIQUE, content BLOB)')
  const add = db.prepare('INSERT INTO files VALUES (?, ?, ?)')
  const blob = new Uint8Array([0, 5, 255])
  assert.deepEqual(add.run(1, 'Текст', blob), { changes: 1, lastInsertRowid: 1 })
  db.prepare('BEGIN IMMEDIATE').all()
  add.run(2, 'two', null)
  db.exec('SAVEPOINT inner_tx')
  add.run(3, 'three', null)
  db.exec('ROLLBACK TO inner_tx; RELEASE inner_tx')
  assert.equal(db.isTransaction, true)
  db.exec('COMMIT')
  assert.equal(db.isTransaction, false)
  const read = db.prepare('SELECT * FROM files WHERE id = $id')
  assert.deepEqual(read.get({ id: 1 }), { id: 1, label: 'Текст', content: blob })
  assert.equal(read.get({ id: 3 }), undefined)
  read.setReturnArrays(true)
  read.setReadBigInts(true)
  assert.deepEqual(read.get({ id: 2 }), [2n, 'two', null])
  assert.throws(() => add.run(1, 'other', null), { code: 'ERR_SQLITE_ERROR', errcode: 1555 })
})
