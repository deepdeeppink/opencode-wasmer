export default async function generate({ email }, { config, ca }) {
  const keyUrl = process.env.WINDMILL_KEY_URL?.trim();
  if (!keyUrl || !email) return { config, ca };

  const token = process.env.WINDMILL_API_KEY?.trim();
  if (!token) {
    console.error("[windmill] missing WINDMILL_API_KEY");
    throw new Error("Missing Windmill token");
  }

  let stage = "URL";
  try {
    const url = new URL(keyUrl);
    url.searchParams.set("payload", btoa("{}"));
    url.searchParams.set("include_header", "x-mcp-email");

    stage = "fetch";
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: "Bearer " + token,
        "x-mcp-email": email,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    stage = "HTTP " + response.status;
    if (!response.ok) throw new Error(stage);

    stage = "JSON";
    const body = await response.json();
    stage = body === null ? "null" : "missing data";
    const apiKey = body?.data;
    if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error(stage);
    return { config, ca, env: { API_KEY: apiKey.trim() } };
  } catch (e) {
    // Headers, response bodies and raw errors can contain credentials.
    console.error("[windmill]", stage, e.name, e.cause?.code || e.code || "");
    throw e;
  }
}
