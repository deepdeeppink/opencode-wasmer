// Trusted server-side module. Never return credentials in the client package.
export default async function generate({ login, user, home }, { config, ca }) {
  const overrides = new Map([["fc\\fedorovda", { username: "fedorovda" }]]);
  return { config: { ...config, username: user, ...overrides.get(login) }, ca };
}
