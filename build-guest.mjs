import { build } from "esbuild";
import { readFile } from "node:fs/promises";
// Only the guest receives local filesystem and child_process implementations.
await build({
  entryPoints: ["guest.js"],
  platform: "node",
  bundle: true,
  conditions: ["workerd"],
  target: "node20",
  minify: true,
  outfile: "node_modules/.guest.cjs",
  alias: { "jsonc-parser": "./node_modules/jsonc-parser/lib/esm/main.js" },
  plugins: [
    {
      name: "wasix",
      setup(builder) {
        builder.onLoad(
          { filter: /[\\/]server[\\/]dist[\\/]workerd\.js$/ },
          async ({ path }) => {
            let contents = await readFile(path, "utf8");
            for (const marker of [
              "EnvironmentHost.node.replace(EnvironmentHost.unavailableLayer),",
              "CrossSpawnSpawner.node.replace(EnvironmentHost.unavailableSpawnerLayer),",
            ]) {
              if (!contents.includes(marker))
                throw Error("Review OpenCode guest execution support");
              contents = contents.replace(marker, "");
            }
            return { contents };
          },
        );
      },
    },
  ],
});
