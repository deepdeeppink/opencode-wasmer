// Wasmer can split both UTF-8 characters and private OSC 777 messages
// between reads. Leave normal terminal sequences for Rio to interpret.
export async function relayOutput(stream, write, handleRequest) {
  const decoder = new TextDecoder();
  const prefix = "\x1b]777;";
  let pending = "";
  let afterCR = false;
  function display(text) {
    if (!text) return;
    if (afterCR && text.startsWith("\n")) {
      write("\n");
      text = text.slice(1);
      if (!text) return;
    }
    afterCR = text.endsWith("\r");
    write(text.replace(/(?<!\r)\n/g, "\r\n"));
  }
  for await (const chunk of stream) {
    pending += decoder.decode(chunk, { stream: true });
    let pos;
    while ((pos = pending.indexOf(prefix)) !== -1) {
      display(pending.slice(0, pos));
      pending = pending.slice(pos);
      const end = pending.indexOf("\x07");
      if (end < 0 && pending.length <= 100) break;
      if (end < 0 || end > 100) {
        display(prefix);
        pending = pending.slice(prefix.length);
        continue;
      }
      if (!handleRequest(pending.slice(prefix.length, end)))
        display(pending.slice(0, end + 1));
      pending = pending.slice(end + 1);
    }
    if (pending.startsWith(prefix)) continue;
    const tail = pending.lastIndexOf("\x1b");
    const split =
      tail >= 0 && prefix.startsWith(pending.slice(tail))
        ? tail
        : pending.length;
    display(pending.slice(0, split));
    pending = pending.slice(split);
  }
  display(pending + decoder.decode());
}
