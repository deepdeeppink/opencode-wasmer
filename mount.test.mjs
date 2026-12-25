import { test } from "node:test";
import assert from "node:assert/strict";
import { DirectoryVolume } from "./mount.js";
import { Projects } from "./projects.js";

const project = (id, name = "demo") => ({
  kind: "directory",
  name,
  id,
  isSameEntry: async (other) => id === other.id,
  getFileHandle: async () => ({ getFile: async () => new Blob([id]) }),
});
const scratch = {
  kind: "directory",
  async *keys() {
    yield "scratch";
  },
  async *entries() {
    yield ["scratch", { kind: "directory" }];
  },
};

test("mounting keeps scratch files, existing projects and their descriptors", async () => {
  const projects = new Projects([], async () => {});
  const volume = new DirectoryVolume(scratch, { mounts: projects.mounts });
  assert.equal(await projects.attach(scratch, project("one")), "/mnt/demo");
  const first = await volume.request("open", ["demo/file", true]);
  assert.equal(await projects.attach(scratch, project("two")), "/mnt/demo-2");
  const second = await volume.request("open", ["demo-2/file", true]);
  assert.equal(await projects.attach(scratch, project("one")), "/mnt/demo");
  assert.deepEqual(
    (await volume.list(".", false)).map((e) => e.name),
    ["scratch", "demo", "demo-2"],
  );
  const read = async (fd) =>
    new TextDecoder().decode(await volume.request("read", [fd, 0, 3]));
  assert.equal(await read(first), "one");
  assert.equal(await read(second), "two");
  assert.equal(
    await projects.attach(scratch, project("three", "scratch")),
    "/mnt/scratch-2",
  );
});

test("reserved paths cannot be reused or written before a fresh grant", async () => {
  const records = [];
  const save = async (record) => {
    records.push(record);
  };
  const original = new Projects([], save);
  await original.attach(scratch, project("one"));
  await original.attach(scratch, project("two"));
  const projects = new Projects([...records], save);
  const volume = new DirectoryVolume(scratch, { mounts: projects.mounts });
  assert.deepEqual(
    (await volume.list("")).map((e) => e.name),
    ["scratch"],
  );
  await assert.rejects(volume.request("mkdir", ["demo"]), { code: "ENOENT" });
  await assert.rejects(
    volume.request("open", ["demo/file", false, true, true]),
    { code: "ENOENT" },
  );
  assert.equal(await projects.attach(scratch, project("three")), "/mnt/demo-3");
  assert.equal(await projects.attach(scratch, project("two")), "/mnt/demo-2");
  assert.equal(await projects.attach(scratch, project("one")), "/mnt/demo");
  assert.equal(records.length, 3);
  assert.equal((await volume.lookup("./demo-2/")).id, "two");
});

test("rejects mount replacement, traversal and cross-project moves", async () => {
  const mounts = new Map([
    ["a", project("one")],
    ["b", project("two")],
  ]);
  const volume = new DirectoryVolume(scratch, { mounts });
  for (const [method, args, code] of [
    ["open", ["a", false, true, true], "EISDIR"],
    ["mkdir", ["./b"], "EEXIST"],
    ["remove", ["a/."], "EBUSY"],
    ["rename", ["a", "tmp"], "EBUSY"],
    ["rename", ["a/file", "b"], "EBUSY"],
    ["rename", ["a/file", "b/file"], "EXDEV"],
    ["rename", ["a/file", "temp"], "EXDEV"],
    ["open", ["a/../b/file", true], "EACCES"],
  ])
    await assert.rejects(volume.request(method, args), { code });
});

test("failed persistence leaves no partial mount", async () => {
  const projects = new Projects([], async () => {
    throw Error("full");
  });
  await assert.rejects(projects.attach(scratch, project("one")), /full/);
  assert.equal(projects.mounts.size, 0);
  assert.deepEqual(projects.records, []);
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
