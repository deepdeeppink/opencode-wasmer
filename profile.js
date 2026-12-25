import "./profile.css";

const ru = navigator.language.startsWith("ru");
const text = (r, e) => (ru ? r : e);
const channelName = "oc:account";

export function finishSignIn(info) {
  info.textContent = text(
    "Вернитесь во вкладку OpenCode. Эту вкладку можно закрыть.",
    "Return to OpenCode. You can close this tab.",
  );
  // This is a hint only. The original tab verifies the profile itself.
  const channel = new BroadcastChannel(channelName);
  channel.postMessage("check");
  channel.close();
}

function createPrompt(check) {
  const dialog = document.createElement("dialog");
  dialog.className = "profile-prompt";
  dialog.lang = text("ru", "en");
  dialog.setAttribute("aria-labelledby", "profile-message");
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  const message = document.createElement("p");
  message.id = "profile-message";
  message.setAttribute("role", "status");
  const login = document.createElement("a");
  login.target = "_blank";
  login.rel = "noopener noreferrer";
  login.textContent = text("Войти в новой вкладке", "Open sign-in tab");
  const retry = document.createElement("button");
  retry.textContent = text("Проверить снова", "Check again");
  retry.onclick = check;
  dialog.append(message, login, retry);

  return {
    show(signIn) {
      message.textContent = signIn
        ? text(
            "Чтобы продолжить работу, войдите в ту же учётную запись и вернитесь сюда.",
            "Sign in with the same account, then return here to continue.",
          )
        : text(
            "Не удалось проверить сессию. Повторим попытку автоматически.",
            "Could not verify your session. Retrying automatically.",
          );
      login.hidden = !signIn;
      login.href = "/?reauth=" + crypto.randomUUID();
      if (!dialog.open) {
        document.body.append(dialog);
        dialog.showModal();
      }
    },
    close() {
      dialog.close();
      dialog.remove();
    },
  };
}

export function watchProfile(profile) {
  const channel = new BroadcastChannel(channelName);
  const prompt = createPrompt(check);
  let request, timer;
  let delay = 2000;

  function setLocked(locked) {
    document.documentElement.classList.toggle("profile-locked", locked);
    const frame = document.querySelector("iframe");
    if (frame) frame.inert = locked;
  }

  // A tab switch or another login invalidates even an in-flight success.
  function lock() {
    clearTimeout(timer);
    request?.abort();
    setLocked(true);
  }

  async function check() {
    lock();
    request = new AbortController();
    const { signal } = request;
    const response = await fetch("/bootstrap.json", {
      method: "HEAD",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    }).catch(() => null);
    if (signal.aborted) return;
    request = null;

    // Only an authenticated, different profile can tear down the guest.
    const current = response?.ok && response.headers.get("X-OC-Profile");
    if (current && current !== profile) return location.reload();
    if (document.hidden) return;
    if (current === profile) {
      delay = 2000;
      setLocked(false);
      prompt.close();
      return;
    }

    // A manual redirect never follows the login portal from a HEAD request.
    const signIn =
      response?.type === "opaqueredirect" ||
      response?.status === 401 ||
      response?.status === 403 ||
      response?.ok;
    prompt.show(signIn);
    if (!signIn) {
      timer = setTimeout(check, delay);
      delay = Math.min(delay * 2, 30000);
    }
  }

  channel.onmessage = check;
  channel.postMessage("check");
  if (document.hidden) lock();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) lock();
    else void check();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void check();
  });
  window.addEventListener("online", () => {
    if (
      !document.hidden &&
      document.documentElement.classList.contains("profile-locked")
    )
      void check();
  });
}
