import { test } from "node:test";
import assert from "node:assert/strict";
import init from "sql.js";
import { storage } from "./storage.js";
test("SQLite WASM cursor, binary values and rollback", async () => {
  const SQL = await init();
  const s = storage(new SQL.Database());
  const exec = s.sql.exec;
  exec("create table a(k text,v blob)");
  const v = Uint8Array.of(42).buffer;
  exec("insert into a values(?,?)", "x", v);
  await s.transaction(async (tx) => {
    exec("delete from a");
    tx.rollback();
  });
  assert.throws(() =>
    s.transactionSync(() => {
      exec("delete from a");
      throw Error("rollback");
    }),
  );
  assert.deepEqual(exec("select * from a").toArray(), [{ k: "x", v }]);
  assert.deepEqual([...exec("select * from a").raw()], [["x", v]]);
});
