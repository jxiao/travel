import type { ViewTrip } from "./models.js";
import { $, errorMessage, link, node, panel } from "./ui.js";

interface SavedCopy {
  savedAt: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

export interface OfflineTrip {
  trip: ViewTrip;
  savedAt: number;
}

const storageKey = "travel-journal:offline-v1:" + new URL("./", document.baseURI).pathname;
const encoder = new TextEncoder();
const encode = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const decode = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));

function savedCopy(): SavedCopy | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "null") as SavedCopy | null;
    if (data && Number.isSafeInteger(data.savedAt) && typeof data.salt === "string" &&
      typeof data.iv === "string" && typeof data.ciphertext === "string") return data;
  } catch {
    // An unavailable browser store cannot contain a usable copy.
  }
}

export function offlineStatus(changedAt = 0) {
  const copy = savedCopy();
  if (!copy) return "Not saved";
  return copy.savedAt < changedAt ? "Refresh saved copy" : "Saved on this device";
}
export const hasOfflineCopy = () => Boolean(savedCopy());
export const forgetOfflineCopy = () => localStorage.removeItem(storageKey);

async function offlineKey(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600_000 }, key,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function prepareShell() {
  if (!("serviceWorker" in navigator)) throw new Error("This browser can’t save a copy for offline use.");
  await navigator.serviceWorker.register("service-worker.js");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("The offline app couldn’t finish downloading. Try again online.")), 12_000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function saveCopy(trip: ViewTrip, passphrase: string) {
  await prepareShell();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await offlineKey(passphrase, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(trip)));
  localStorage.setItem(storageKey, JSON.stringify({
    savedAt: Date.now(), salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)),
  } satisfies SavedCopy));
}

const savedTime = (date: number) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);

function passwordForm(buttonText: string, saving: boolean) {
  const form = node("form", "", "offline-form");
  const label = node("label", "Offline passphrase");
  const password = node("input");
  password.type = "password";
  password.required = true;
  password.autocomplete = saving ? "new-password" : "current-password";
  password.maxLength = 160;
  if (saving) password.minLength = 8;
  label.append(password);
  const status = node("p", "", "muted");
  status.setAttribute("role", "status");
  const submit = node("button", buttonText, "primary");
  form.append(label, submit, status);
  return { form, password, status, submit };
}

export async function showOfflineTrip(): Promise<OfflineTrip | undefined> {
  const section = panel("offline-unlock", "Offline itinerary");
  const copy = savedCopy();
  $("status").textContent = "";
  $("open-offline").hidden = true;
  const online = link("Open online", "./", "action");
  if (!copy) {
    section.append(node("p", "There’s no offline copy on this device. Open Travel Journal online to save one."), online);
    $("content").replaceChildren(section);
    return;
  }
  const { form, password, status, submit } = passwordForm("Unlock itinerary", false);
  section.append(node("p", "Saved " + savedTime(copy.savedAt) + " on this device."), form, online);
  $("content").replaceChildren(section);
  return new Promise((resolve) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = "Unlocking…";
      try {
        const key = await offlineKey(password.value, decode(copy.salt));
        const bytes = await crypto.subtle.decrypt({ name: "AES-GCM", iv: decode(copy.iv) }, key, decode(copy.ciphertext));
        const trip: ViewTrip = JSON.parse(new TextDecoder().decode(bytes));
        form.reset();
        resolve({ trip, savedAt: copy.savedAt });
      } catch {
        status.textContent = "Couldn’t unlock this copy. Check your offline passphrase.";
      } finally {
        submit.disabled = false;
      }
    });
  });
}

export function offlineSettings(currentTrip: () => ViewTrip, savedAt?: number) {
  const section = panel("offline", "Offline access");
  if (savedAt) {
    section.append(node("p", "This copy was saved " + savedTime(savedAt) + "."),
      link("Lock offline copy", "?offline=1#offline", "action"), link("Open online", "./", "action"));
    return section;
  }
  const { form, password, status, submit } = passwordForm("Save offline copy", true);
  const remove = node("button", "Remove offline copy", "action");
  const saved = node("p", "", "muted");
  const updateControls = () => {
    const copy = savedCopy();
    saved.textContent = copy ? "Saved on this device " + savedTime(copy.savedAt) + "." : "";
    section.dispatchEvent(new Event("offline-copy-change"));
    remove.hidden = !copy;
    submit.textContent = copy ? "Replace offline copy" : "Save offline copy";
  };
  section.append(node("p", "Save a read-only copy of this trip, including bookings and saved places. Use an offline passphrase with at least 8 characters to protect it on this device."),
    node("p", "On iPhone, open this site in Safari, tap Share, then Add to Home Screen. Open it from the icon and save your offline copy there.", "muted"),
    form, saved, remove);
  updateControls();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = remove.disabled = true;
    status.textContent = "Preparing your offline copy…";
    try {
      await saveCopy(currentTrip(), password.value);
      form.reset();
      status.textContent = "Offline copy ready. Open Travel Journal again to unlock it when you’re offline.";
      updateControls();
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      submit.disabled = remove.disabled = false;
    }
  });
  remove.addEventListener("click", () => {
    try {
      forgetOfflineCopy();
      status.textContent = "Offline copy removed.";
      updateControls();
    } catch {
      status.textContent = "Couldn’t remove the copy. Clear this site’s data in your browser settings.";
    }
  });
  return section;
}
