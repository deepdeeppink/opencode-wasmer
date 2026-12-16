import { test } from "node:test";
import assert from "node:assert/strict";
import { DirectoryVolume } from "./mount.js";

test("replacing a folder never reuses a previous project descriptor", async () => {
  const dir = (text) => ({
    getFileHandle: async () => ({ getFile: async () => new Blob([text]) }),
  });
  const volume = new DirectoryVolume(dir("old"));
  const old = await volume.request("open", ["file", true, true]);
  volume.replaceRoot(dir("new"));
  const current = await volume.request("open", ["file", true, false]);
  await assert.rejects(volume.request("write", [old, 0, new Uint8Array([0])]), {
    code: "EBADF",
  });
  await volume.request("close", [old]);
  assert.equal(
    new TextDecoder().decode(await volume.request("read", [current, 0, 3])),
    "new",
  );
});

test("binding a directory does not enumerate or read it", () => {
  const root = new Proxy(
    {},
    {
      get() {
        assert.fail("Unexpected project access");
      },
    },
  );
  assert.equal(new DirectoryVolume(root).root, root);
});
test("listing touches only requested children and no file contents", async () => {
  const root = {
    kind: "directory",
    async *entries() {
      yield [
        "src",
        {
          kind: "directory",
          entries() {
            assert.fail("recursive walk");
          },
        },
      ];
      yield [
        "data",
        {
          kind: "file",
          getFile() {
            assert.fail("read contents");
          },
        },
      ];
    },
  };
  assert.deepEqual(await new DirectoryVolume(root).list("", false), [
    { name: "src", kind: "directory" },
    { name: "data", kind: "file" },
  ]);
});
test("nested reads use fresh, bounded slices on an open descriptor", async () => {
  let content = "abcd";
  const file = { kind: "file", getFile: async () => new Blob([content]) };
  const root = {
    getDirectoryHandle: async (name) => {
      assert.equal(name, "src");
      return {
        getFileHandle: async (name) => {
          assert.equal(name, "test");
          return file;
        },
      };
    },
  };
  const fs = new DirectoryVolume(root);
  const id = await fs.request("open", ["src/test", true, false]);
  const read = async () =>
    new TextDecoder().decode(await fs.request("read", [id, 1, 2]));
  assert.equal(await read(), "bc");
  content = "1234";
  assert.equal(await read(), "23");
  await fs.request("close", [id]);
  await assert.rejects(read, { code: "EBADF" });
});
test("rejects escaping paths before accessing a handle", async () => {
  const fs = new DirectoryVolume({});
  for (const path of [
    "../other",
    "a/../../b",
    "/absolute",
    "..\\file",
    "C:/test",
    "a\0b",
  ])
    await assert.rejects(fs.lookup(path), { code: "EACCES" });
});
test("write waits for close and propagates permission failures", async () => {
  const denied = new DOMException("denied", "NotAllowedError");
  const file = {
    createWritable: async () => ({
      write: async () => {},
      close: async () => {
        throw denied;
      },
      abort: async () => {},
    }),
  };
  const fs = new DirectoryVolume({ getFileHandle: async () => file });
  const id = await fs.request("open", ["file", false, true]);
  await assert.rejects(fs.request("write", [id, 0, new Uint8Array([42])]), {
    name: "NotAllowedError",
  });
});
