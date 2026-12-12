// The node:sqlite subset used by @effect/sql-sqlite-node. Edge.js 0.2.5
// exposes the module name but does not implement its native SQLite binding.
// sql.js runs SQLite itself in Wasm and embeds its binary in this bundle.
const fs = require('node:fs')
const initSqlJs = require('sql.js/dist/sql-wasm-inline.js')
let SQL
exports.ready = initSqlJs().then((module) => {
  SQL = module
})

function sqliteCall(fn) {
  try {
    return fn()
  } catch (error) {
    // OpenCode checks the result code when probing optional features like FTS5.
    if (typeof error?.errcode === 'number') error.code = 'ERR_SQLITE_ERROR'
    throw error
  }
}

class DatabaseSync {
  constructor(filename, options = {}) {
    if (!SQL) throw new Error('Wait for sqlite.ready before opening the database')
    this.filename = filename === ':memory:' || filename === '' ? null : filename
    this.readOnly = !!options.readOnly
    const bytes =
      this.filename && (this.readOnly || fs.existsSync(this.filename)) ? fs.readFileSync(this.filename) : null
    this.db = sqliteCall(() => new SQL.Database(bytes?.length ? bytes : undefined))
    this.depth = 0
    if (options.enableForeignKeyConstraints !== false) this.db.run('PRAGMA foreign_keys = ON')
    if (this.readOnly) this.db.run('PRAGMA query_only = ON')
  }

  get isOpen() {
    return this.db !== null
  }
  get isTransaction() {
    return this.depth > 0
  }

  // Effect uses BEGIN, COMMIT, ROLLBACK and nested SAVEPOINTs.
  completed(source) {
    const sql = source.trimStart()
    if (/^(BEGIN|SAVEPOINT)\b/i.test(sql)) this.depth++
    else if (/^RELEASE\b/i.test(sql)) this.depth = Math.max(0, this.depth - 1)
    else if (/^(COMMIT|END|ROLLBACK(?!\s+(TRANSACTION\s+)?TO\b))\b/i.test(sql)) this.depth = 0
  }

  exec(sql) {
    sqliteCall(() => {
      for (const stmt of this.db.iterateStatements(sql)) {
        const source = stmt.getSQL()
        while (stmt.step()) {
          /* drain any result set */
        }
        this.completed(source)
      }
    })
  }

  prepare(sql) {
    return new StatementSync(this, sql)
  }

  close() {
    if (!this.db) return
    if (this.isTransaction) this.db.run('ROLLBACK')
    if (this.filename && !this.readOnly) {
      fs.writeFileSync(this.filename, this.db.export(), { mode: 0o600 })
    }
    this.db.close()
    this.db = null
    this.depth = 0
  }

  loadExtension() {
    throw new Error('Native SQLite extensions are unavailable in Wasmer')
  }
}

class StatementSync {
  constructor(database, sourceSQL) {
    this.database = database
    this.sourceSQL = sourceSQL
    this.arrays = false
    this.bigInts = false
  }

  setReturnArrays(value) {
    this.arrays = value
  }
  setReadBigInts(value) {
    this.bigInts = value
  }

  // Effect caches statements. Keep only the SQL in its cache so each temporary
  // Wasm statement can be finalized as soon as the operation completes.
  withStatement(fn) {
    return sqliteCall(() => {
      const stmt = this.database.db.prepare(this.sourceSQL)
      try {
        return fn(stmt)
      } finally {
        stmt.free()
      }
    })
  }

  columns() {
    return this.withStatement((stmt) => stmt.getColumnNames().map((name) => ({ name })))
  }

  execute(args, mode) {
    const config = { useBigInt: this.bigInts }
    const rows = this.withStatement((stmt) => {
      if (args.length === 1 && args[0] && typeof args[0] === 'object' && !ArrayBuffer.isView(args[0])) {
        const named = Object.create(null)
        for (const [key, value] of Object.entries(args[0])) {
          if (/^[:@$]/.test(key)) named[key] = value
          else for (const prefix of [':', '@', '$']) named[prefix + key] = value
        }
        stmt.bind(named)
      } else if (args.length) stmt.bind(args)
      const result = []
      while (stmt.step()) {
        if (mode === 'run') continue
        result.push(this.arrays ? stmt.get(null, config) : stmt.getAsObject(null, config))
        if (mode === 'get') break
      }
      return result
    })
    this.database.completed(this.sourceSQL)
    if (mode === 'run') {
      const info = this.database.db.prepare(
        'SELECT changes() AS changes, last_insert_rowid() AS lastInsertRowid',
      )
      try {
        info.step()
        return info.getAsObject(null, config)
      } finally {
        info.free()
      }
    }
    return mode === 'get' ? rows[0] : rows
  }

  all(...args) {
    return this.execute(args, 'all')
  }
  get(...args) {
    return this.execute(args, 'get')
  }
  run(...args) {
    return this.execute(args, 'run')
  }
  iterate(...args) {
    return this.all(...args).values()
  }
}

exports.DatabaseSync = DatabaseSync
exports.StatementSync = StatementSync
exports.backup = async (database, path, options = {}) => {
  const totalPages = database.prepare('PRAGMA page_count').get().page_count
  fs.writeFileSync(path, database.db.export(), { mode: 0o600 })
  options.progress?.({ totalPages, remainingPages: 0 })
  return totalPages
}
