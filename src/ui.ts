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
  const host = URL.parse(url)?.hostname;
  const label = host === "tabelog.com" || host === "www.tabelog.com" ? "Tabelog listing" :
    host === "maps.app.goo.gl" || host === "maps.google.com" ? "Open map" : "Open link";
  return link(label, url, "action");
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
