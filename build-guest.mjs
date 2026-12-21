import { build } from "esbuild";
import { readFile } from "node:fs/promises";
// Only the guest receives local filesystem and child_process implementations.
let stripped = false,
  explicitOrigins = false;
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
        // Remove the bundled models.dev payload and implicit localhost probes.
        builder.onLoad(
          { filter: /[\\/]core[\\/]dist[\\/]chunks[\\/]project-[^/\\]+\.js$/ },
          async ({ path }) => {
            const contents = await readFile(path, "utf8");
            if (
              contents.includes('var bundled2 = { base: "H4sI') &&
              contents.trimEnd().endsWith("export { bundled2 };")
            ) {
              stripped = true;
              return {
                contents:
                  'export const bundled2 = { base: "", dateCosts: [] };',
              };
            }
            const discovery =
              "const defaultOrigin = origin ?? (remote ? undefined : input.origin);";
            if (contents.includes(discovery)) {
              explicitOrigins = true;
              return {
                contents: contents.replace(
                  discovery,
                  "const defaultOrigin = origin;",
                ),
              };
            }
            return { contents };
          },
        );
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

if (!stripped || !explicitOrigins)
  throw Error("Review offline provider catalog patches");
