const original = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(input.url ?? input, location.href);
  if (
    url.origin === location.origin &&
    /^\/(opencode\/)?api\//.test(url.pathname)
  )
    return parent.guestFetch(new Request(input, init));
  return original(input, init);
};
history.replaceState(null, "", "/opencode/");
