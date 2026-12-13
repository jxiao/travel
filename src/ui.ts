import type { TravelMode } from "./models.js";

export function $(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error("Missing page element: " + id);
  return element;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Could not complete the request. Try again.";
}
export const routeDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
export const longDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
const shortDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
export const formatDate = (date: string, formatter = shortDate) => formatter.format(new Date(date + "T00:00:00Z"));

export function formatTime(time: string) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(time);
  if (!match || Number(match[1]) > 23) return time;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}:${match[2]} ${hour < 12 ? "AM" : "PM"}`;
}

export function displayTimes(text: string) {
  return text.replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b(?!:\d|\s*[AP]M)/gi, formatTime);
}

const iconPaths = {
  home: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm11-2v4M8 3v4M3 10h18m-14 5h3m4 0h3",
  compass: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-5-4-2 6-6 2 2-6 6-2Z",
  ticket: "M4 6h16a1 1 0 0 1 1 1v3a2 2 0 1 0 0 4v3a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-3a2 2 0 1 0 0-4V7a1 1 0 0 1 1-1Zm11 3v1m0 4v1",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  pin: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Zm-4.5 0a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  rest: "M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z",
  train: "M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Zm0 6h14m-11 6-2 4m10-4 2 4M8 14h.01M16 14h.01",
  food: "M5 3v7a3 3 0 0 0 6 0V3M8 3v18M19 3c-3 2-4 5-4 9h4m0-9v18",
};

export function icon(name: keyof typeof iconPaths) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("icon");
  const path = document.createElementNS(namespace, "path");
  path.setAttribute("d", iconPaths[name]);
  if (name === "more") path.setAttribute("stroke-width", "3");
  svg.append(path);
  return svg;
}

export function node<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, text?: string, className?: string): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function link(label: string, href: string, className?: string) {
  const anchor = node("a", label, className);
  anchor.href = href;
  if (anchor.protocol === "https:" && anchor.origin !== location.origin) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  return anchor;
}

export function directions(destination: string, origin?: string, mode?: TravelMode, label = "Directions") {
  const params = new URLSearchParams({ api: "1", destination });
  if (origin) params.set("origin", origin);
  if (mode) params.set("travelmode", mode);
  return link(label, "https://www.google.com/maps/dir/?" + params, "action");
}

export function savedPlaceLink(url: string) {
  const host = new URL(url).hostname;
  const label = host === "tabelog.com" || host === "www.tabelog.com" ? "Tabelog listing" :
    host === "maps.app.goo.gl" || host === "maps.google.com" ? "Open map" : "Open link";
  return link(label, url, "action");
}

export function addressTools(address: string) {
  const actions = node("div", "", "stop-actions address-tools");
  const copy = node("button", "Copy address", "action");
  const status = node("span", "", "muted");
  status.setAttribute("role", "status");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(address);
      status.textContent = "Address copied.";
    } catch {
      status.textContent = "Select the address above to copy it.";
    }
  });
  const params = new URLSearchParams({ api: "1", query: address });
  actions.append(copy, link("Google Maps", "https://www.google.com/maps/search/?" + params, "action"), status);
  return actions;
}

export function details(label: string, ...children: (Node | string)[]) {
  const element = node("details");
  element.append(node("summary", label), ...children);
  return element;
}

export function panel(id: string, title?: string) {
  const section = node("section", "", "panel");
  section.id = id;
  if (title) section.append(node("h2", title, "section-title"));
  return section;
}

export function tag(status: string) {
  return node("span", status, "tag " + status.toLowerCase().replaceAll(" ", "-"));
}
