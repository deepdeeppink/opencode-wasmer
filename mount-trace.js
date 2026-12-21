let serial = 0;
export function mountTrace() {
  const id = ++serial;
  const start = performance.now();
  let last = start,
    stage = "start";
  const log = (event, details = {}) => {
    const now = performance.now();
    console.log("[mount #" + id + "] " + event, {
      at: new Date().toISOString(),
      elapsedMs: Math.round(now - start),
      stepMs: Math.round(now - last),
      ...details,
    });
    last = now;
    stage = event;
  };
  const timer = setInterval(
    () =>
      console.log("[mount #" + id + "] waiting", {
        stage,
        elapsedMs: Math.round(performance.now() - start),
        waitingMs: Math.round(performance.now() - last),
      }),
    5000,
  );
  log.stop = () => clearInterval(timer);
  return log;
}
export function failure(e) {
  return {
    name: e.name,
    message: e.message,
    code: e.code,
    cause: e.cause?.name,
    stack: e.stack,
  };
}
