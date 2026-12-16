export function storage(db, alarm, save) {
  let depth = 0,
    dirty = false,
    scheduled = false;
  function schedule() {
    if (!save || depth || scheduled || !dirty) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      if (depth) return;
      save();
      dirty = false;
    }, 500);
  }
  let timer,
    seq = 0;
  function begin() {
    const name = "oc" + ++seq;
    db.run("SAVEPOINT " + name);
    depth++;
    return (rollback) => {
      if (rollback) db.run("ROLLBACK TO " + name);
      db.run("RELEASE " + name);
      depth--;
      schedule();
    };
  }
  return {
    sql: {
      exec(query, ...params) {
        const rows = [];
        let columnNames = [];
        for (const stmt of db.iterateStatements(query)) {
          if (params.length)
            stmt.bind(
              params.map((v) =>
                v instanceof ArrayBuffer ? new Uint8Array(v) : v,
              ),
            );
          columnNames = stmt.getColumnNames();
          rows.length = 0;
          while (stmt.step())
            rows.push(
              stmt
                .get()
                .map((v) => (v instanceof Uint8Array ? v.slice().buffer : v)),
            );
        }
        if (!/^\s*(select|explain)\b/i.test(query)) {
          dirty = true;
          schedule();
        }
        return {
          columnNames,
          raw: () => rows.values(),
          toArray: () =>
            rows.map((row) =>
              Object.fromEntries(columnNames.map((name, i) => [name, row[i]])),
            ),
        };
      },
    },
    async transaction(fn) {
      const end = begin();
      let rollback = true;
      try {
        rollback = false;
        return await fn({
          rollback() {
            rollback = true;
          },
        });
      } catch (e) {
        rollback = true;
        throw e;
      } finally {
        end(rollback);
      }
    },
    transactionSync(fn) {
      const end = begin();
      let rollback = true;
      try {
        const result = fn();
        rollback = false;
        return result;
      } finally {
        end(rollback);
      }
    },
    async setAlarm(at) {
      clearTimeout(timer);
      timer = setTimeout(alarm, Math.max(0, +at - Date.now()));
    },
    async deleteAlarm() {
      clearTimeout(timer);
    },
  };
}
