import { logActivity } from "./activity";

export async function openExternalUrl(
  url: string,
  context?: { surface?: string; title?: string },
): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  logActivity({
    kind: "ui",
    surface: context?.surface ?? "ui",
    action: "external_link_open",
    detail: context?.title ?? url,
    data: { url, title: context?.title },
  });
  const tauri = (window as unknown as {
    __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  }).__TAURI_INTERNALS__;
  if (tauri?.invoke) {
    try {
      await tauri.invoke("open_external", { url });
      return;
    } catch {
      // Fall through to window.open.
    }
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
