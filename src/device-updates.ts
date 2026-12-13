import type { Api } from "./api.js";
import { errorMessage, node } from "./ui.js";

export function deviceUpdates(api: Api, trip: string, publicKey: string, enroll: boolean) {
  const section = node("section");
  section.append(node("h3", "Device notifications"));
  const status = node("p");
  status.setAttribute("role", "status");
  section.append(status);
  const ios =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (ios && !matchMedia("(display-mode: standalone)").matches) {
    status.textContent =
      "To enable on iPhone or iPad, add Travel Journal to your Home Screen and open it there.";
    return section;
  }
  if (
    !window.isSecureContext ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    status.textContent = "This browser does not support device notifications.";
    return section;
  }
  const toggle = node("button", "Enable on this device");
  const mute = node("button", "Mute this device");
  mute.hidden = true;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  section.append(
    node(
      "p",
      "Booking openings and upcoming stop changes only. Quiet hours: 9 p.m.–8 a.m. (" +
        zone +
        "). Lock-screen text is generic.",
    ),
    toggle,
    mute,
  );
  let sub: PushSubscription | null = null;
  let enabled = false,
    muted = false;
  const request = (action: string, extra: object = {}) =>
    api.request<{ enabled: boolean; muted?: boolean }>("push/" + encodeURIComponent(trip), {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Travel-Edit": "1" },
      body: JSON.stringify({ endpoint: sub?.endpoint, action, ...extra }),
    });
  function paint(state: { enabled: boolean; muted?: boolean }) {
    enabled = state.enabled;
    muted = Boolean(state.muted);
    toggle.textContent = enabled ? "Disable on this device" : "Enable on this device";
    toggle.hidden = !enabled && !enroll;
    mute.hidden = !enabled || !enroll;
    mute.textContent = muted ? "Resume this device" : "Mute this device";
    status.textContent = enabled
      ? muted
        ? "Muted."
        : "Enabled for this trip."
      : enroll
        ? "Off on this device."
        : "New device enrollment is paused.";
  }
  async function busy(work: () => Promise<void>) {
    toggle.disabled = mute.disabled = true;
    try {
      await work();
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      toggle.disabled = mute.disabled = false;
    }
  }
  void busy(async () => {
    const reg = await navigator.serviceWorker.getRegistration("./");
    sub = (await reg?.pushManager.getSubscription()) ?? null;
    paint(sub ? await request("status") : { enabled: false });
  });
  toggle.onclick = () =>
    busy(async () => {
      if (!navigator.onLine) throw new Error("Connect to the internet to change notifications.");
      if (enabled && sub) {
        const result = await request("disable");
        paint(result);
        await sub.unsubscribe();
        sub = null;
        return;
      }
      if (Notification.permission === "denied")
        throw new Error("Notifications are blocked in this device’s site settings.");
      if ((await Notification.requestPermission()) !== "granted")
        throw new Error("Permission was not granted. Notifications are off.");
      await navigator.serviceWorker.register("service-worker.js");
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      sub =
        existing ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
      try {
        paint(
          await request("enable", {
            ...sub.toJSON().keys,
            expirationTime: sub.expirationTime,
            zone,
            consent: true,
          }),
        );
      } catch (error) {
        // A timed-out request may have succeeded. Check the server before showing an enabled state.
        try {
          paint(await request("status"));
        } catch {
          /* Show the original failure. */
        }
        throw error;
      }
    });
  mute.onclick = () => busy(async () => paint(await request(muted ? "resume" : "mute")));
  return section;
}
