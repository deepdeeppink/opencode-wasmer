// Pi extension loaded only by the interactive CLI inside Wasmer.
import { existsSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
export default function mount(pi) {
  pi.on("user_bash", async ({ command }, ctx) => {
    if (command.trim() === "reboot") {
      process.stdout.write(
        "\x1b]777;reboot;" + process.env.PI_MOUNT_TOKEN + "\x07",
      );
      return {
        result: { output: "", exitCode: 0, cancelled: false, truncated: false },
      };
    }
    if (command.trim() !== "mount") return;
    if (!ctx.isIdle())
      throw Error("Wait for Pi to finish before mounting a folder.");
    const id = randomUUID();
    const file = "/pi/mount-" + id;
    process.stdout.write(
      "\x1b]777;mount;" + process.env.PI_MOUNT_TOKEN + ";" + id + "\x07",
    );
    const deadline = Date.now() + 180000;
    while (!existsSync(file) || !statSync(file).size) {
      if (Date.now() > deadline) throw Error("Folder selection timed out");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const result = JSON.parse(readFileSync(file, "utf8"));
    unlinkSync(file);
    return { result: { ...result, truncated: false } };
  });
}
