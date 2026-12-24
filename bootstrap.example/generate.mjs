// Set the internal HTTPS endpoint here to enable per-user keys.
const keyUrl = "";

export default async function generate({ email }, { config, ca }) {
  if (!keyUrl || !email) return { config, ca };

  const response = await fetch(keyUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Key API HTTP ${response.status}`);

  const { apiKey } = await response.json();
  if (typeof apiKey !== "string" || !apiKey.trim())
    throw new Error("Missing apiKey");
  return { config, ca, env: { API_KEY: apiKey.trim() } };
}
