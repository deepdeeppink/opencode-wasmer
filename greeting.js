const message = "Wake up, Neo...\nFollow the white rabbit...";
const hints =
  "Hints:\nЭто безопасная изолированная песочница для работы с AI-агентом\nmount   Подключить папку к /workspace\n\nДождитесь завершения загрузки...";
const start = "\x1b[H\x1b[2J\x1b[38;2;110;230;255m";
const bodyColor = "\x1b[38;2;237;235;237m";

function* typeLines(text, speed, hold) {
  for (let i = 1; i <= text.length; i++) {
    const char = text[i - 1];
    let delay = speed;
    if (i === text.length) delay = hold;
    else if (text[i] === "\n") delay = 320;
    else if (char === ",") delay = 180;
    else if (char === ".") delay = 115;
    yield { text: text.slice(0, i), delay };
  }
}

export function* greetingFrames() {
  yield* typeLines(message, 64, 850);
  for (let i = message.length - 1; i >= 0; i--) {
    yield { text: message.slice(0, i), delay: i === 0 ? 180 : 32 };
  }
  yield* typeLines(hints, 36, 680);
}

// Only redraw when deleting. During typing Rio advances its own cursor.
export function playGreeting(term, signal, reducedMotion) {
  return new Promise((resolve) => {
    const frames = greetingFrames();
    let timer;
    let previous = "";
    function show(text) {
      const styled = text.replace("Hints:\n", "Hints:\n" + bodyColor);
      if (styled === previous) return;
      const output =
        previous && styled.startsWith(previous)
          ? styled.slice(previous.length)
          : start + styled;
      term.write(output.replaceAll("\n", "\r\n"));
      previous = styled;
    }
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      show(hints);
      term.write("\x1b[0m\r\n\r\n");
      resolve();
    }
    function advance() {
      const frame = frames.next();
      if (frame.done) return finish();
      show(frame.value.text);
      timer = setTimeout(advance, frame.value.delay);
    }
    if (reducedMotion || signal.aborted) return finish();
    signal.addEventListener("abort", finish, { once: true });
    advance();
  });
}
