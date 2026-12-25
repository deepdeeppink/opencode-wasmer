// The guest's recursive file finder fails under WASIX. Search names only
// within the directory the user granted to this tab.
export async function findWorkspaceFiles(root, params, signal) {
  const query = (params.get("query") || "").toLowerCase();
  const type = params.get("type");
  const limit = Number(params.get("limit")) || 100;
  const data = [];
  const queue = [[root, ""]];
  for (const [dir, prefix] of queue) {
    signal.throwIfAborted();
    try {
      for await (const handle of dir.values()) {
        signal.throwIfAborted();
        const { name, kind } = handle;
        if (kind === "directory" && (name === ".git" || name === "node_modules")) continue;
        const path = prefix + name;
        if (kind === "directory") queue.push([handle, path + "/"]);
        if (type && kind !== type) continue;
        const lower = path.toLowerCase();
        let pos = 0;
        for (const ch of lower) {
          if (ch === query[pos]) pos++;
        }
        if (pos !== query.length) continue;
        const score = name.toLowerCase().startsWith(query) ? 0 : lower.includes(query) ? 1 : 2;
        data.push({ path, type: kind, score });
        if (!query && data.length >= limit) return result();
      }
    } catch (error) {
      if (!prefix || error.name !== "NotFoundError") throw error;
    }
  }
  data.sort((a, b) => a.score - b.score || a.path.length - b.path.length);
  return result();

  function result() {
    return Response.json({
      location: { directory: params.get("location[directory]") },
      data: data.slice(0, limit).map(({ path, type }) => ({ path, type })),
    });
  }
}
