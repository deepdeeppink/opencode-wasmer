// Only prepackaged registry metadata and content-addressed WebCs are allowed.
export async function offlineFetch(request) {
  const url = new URL(request.url);
  let file;
  if (url.hostname === "registry.wasmer.io" && url.pathname === "/graphql") {
    const {query} = await request.json();
    const id = /getPackage\(name:\s*"([\w-]+)\/([\w-]+)"\)/.exec(query);
    if (id) file = id[1] + "-" + id[2] + ".json";
  } else if (url.hostname === "cdn.wasmer.io") {
    file = /^\/webcimages\/([a-f0-9]{64}\.webc)$/.exec(url.pathname)?.[1];
  }
  if (!file) throw Error("Unsupported offline Wasmer request: " + url.origin + url.pathname);
  const response = await fetch("/packages/" + file, {signal:request.signal,redirect:"error",mode:"same-origin"});
  if (!response.ok) throw Error("Missing offline package: " + file);
  return response;
}
