import { greetingFrames, playGreeting } from "./greeting.js";
import test from "node:test";
import assert from "node:assert/strict";
import { relayOutput } from "./terminal-output.js";

const bytes = (s) => new TextEncoder().encode(s);

test("split UTF-8, ANSI and private OSC messages survive every boundary", async () => {
  const command = "mount;" + "a".repeat(36) + ";" + "b".repeat(36);
  const marker = "\x1b]777;" + command + "\x07";
  const input = bytes("папка\r\n" + marker + "\x1b[32mOK\n" + marker);
  for (let split = 0; split <= input.length; split++) {
    let output = "";
    const calls = [];
    await relayOutput(
      [input.slice(0, split), input.slice(split)],
      (text) => (output += text),
      (data) => calls.push(data),
    );
    assert.deepEqual(calls, [command, command]);
    assert.equal(output, "папка\r\n\x1b[32mOK\r\n");
  }
});

test("unknown and unfinished escape sequences reach the terminal unchanged", async () => {
  const text = "\x1b]0;title\x07\x1b]777;other\x07\x1b]777;unfinished";
  let output = "";
  await relayOutput(
    [...bytes(text)].map((b) => Uint8Array.of(b)),
    (s) => (output += s),
    () => false,
  );
  assert.equal(output, text);
});

test("the intro types both lines and erases one character per frame", () => {
  const full = "Wake up, Neo...\nFollow the white rabbit...";
  const frames = Array.from(greetingFrames(), (f) => f.text);
  const hints = frames.at(-1);
  assert.match(
    hints,
    /^Hints:\n.*mount   Подключить папку к \/workspace.*загрузки\.\.\.$/s,
  );
  const typed = frames.splice(full.length * 2);
  assert.deepEqual(
    typed,
    Array.from(hints, (_, i) => hints.slice(0, i + 1)),
  );
  for (let i = 1; i <= full.length; i++) {
    assert.equal(frames[i - 1], full.slice(0, i));
    assert.equal(frames[frames.length - i], full.slice(0, i - 1));
  }
});

test("skipping and reduced motion leave only the plain hints", async () => {
  for (const reduced of [true, false]) {
    const controller = new AbortController();
    const writes = [];
    const term = {
      options: { cols: 80, rows: 24 },
      write: (text) => writes.push(text),
    };
    const done = playGreeting(term, controller.signal, reduced);
    controller.abort();
    await done;
    const body = Array.from(greetingFrames())
      .at(-1)
      .text.split("\n")
      .slice(1)
      .join("\r\n");
    assert.ok(
      writes
        .join("")
        .endsWith(
          "\x1b[38;2;110;230;255mHints:\r\n\x1b[38;2;237;235;237m" +
            body +
            "\x1b[0m\r\n\r\n",
        ),
    );
  }
});
