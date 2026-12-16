export function identity(login) {
  if (typeof login !== "string" || login.length > 150)
    throw Error("Invalid login");
  const parts = login.split("\\");
  if (
    parts.length > 2 ||
    parts.some(
      (part) =>
        !/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,73}$/.test(part) || part.endsWith("."),
    )
  )
    throw Error("Invalid login");
  const user = parts.at(-1);
  return {
    login,
    user,
    home: "/home/" + user,
    profile: encodeURIComponent(login),
  };
}
