import { useSyncExternalStore } from "react";
const go = (url) => {
  history.replaceState(null, "", url);
  dispatchEvent(new Event("popstate"));
};
const router = { replace: go, push: go, refresh: () => location.reload() };
export const useRouter = () => router;
const subscribe = (f) => {
  addEventListener("popstate", f);
  return () => removeEventListener("popstate", f);
};
let params;
export function useSearchParams() {
  const s = useSyncExternalStore(subscribe, () => location.search);
  if (params?.s !== s) params = { s, value: new URLSearchParams(s) };
  return params.value;
}
