import type { Place } from "./models.js";
import { formatDate, link } from "./ui.js";

export const diningIdeas = [
  { area: "Shibuya", title: "Hayashi", score: "3.77", notes: "A destination ramen counter with a short menu. Check the opening days and have a backup if there’s a line.",
    url: "https://tabelog.com/en/tokyo/A1303/A130301/13003367/" },
  { area: "Shimokitazawa", title: "Hiroeya", score: "3.44", notes: "A family-run neighborhood diner with soba, curry udon, rice bowls, and ramen.",
    url: "https://tabelog.com/en/tokyo/A1318/A131802/13067768/", context: "https://deeptokyo.jp/en/spot/food_gourmet/11974/" },
  { area: "Asakusa", title: "Asakusa Ramen Yoroiya", score: "3.65", notes: "A father-and-son shop by Sensō-ji with yuzu-scented shoyu ramen.",
    url: "https://tabelog.com/en/tokyo/A1311/A131102/13003715/", context: "https://www.youtube.com/watch?v=M_MxKWpmn5k" },
];

const listingPattern = /^https:\/\/(?:www\.)?tabelog\.com\/(?:en\/)?[a-z]+\/A\d{4}\/A\d{6}\/(\d{8})\/?$/;
const diningCategory = /^(food|restaurant|sushi|ramen|japanese food|matcha|bar|cafe|café|dining|izakaya)$/i;

export function appendDiningLink(parent: HTMLElement, place: Place | undefined, stop: { title: string; url?: string }) {
  if (place?.category && !diningCategory.test(place.category)) return;
  const candidates = [stop.url, place?.tabelog?.url, place?.url, place?.bookingUrl,
    ...(place?.sources ?? []).map(source => source.url)];
  const listings = new Map<string, string>();
  for (const url of candidates) {
    const id = url && listingPattern.exec(url)?.[1];
    if (id) listings.set(id, url);
  }
  // Two branches in the same record require a traveler to identify the intended listing.
  const explicit = place?.tabelog?.url;
  const url = explicit ?? (listings.size === 1 ? [...listings.values()][0] : undefined);
  const id = url && listingPattern.exec(url)?.[1];
  if (!id || !url) return;
  const saved = place?.tabelog?.snapshot;
  const pick = diningIdeas.find(p => listingPattern.exec(p.url)?.[1] === id && p.title === (place?.title ?? stop.title));
  const snapshot = saved ?? (pick && { listingId: id, score: Number(pick.score), checkedOn: "2026-12-06" });
  let label = "View on Tabelog";
  if (snapshot && snapshot.listingId === id && Number.isFinite(snapshot.score) &&
      snapshot.score >= 1 && snapshot.score <= 5 && /^\d{4}-\d{2}-\d{2}$/.test(snapshot.checkedOn)) {
    const day = new Date(snapshot.checkedOn + "T00:00:00Z");
    if (Number.isFinite(day.valueOf()) && day.toISOString().startsWith(snapshot.checkedOn) && day.valueOf() <= Date.now()) {
      label = "Tabelog " + snapshot.score.toFixed(2) + " · checked " + formatDate(snapshot.checkedOn);
    }
  }
  const anchor = link(label, url, "action dining-listing");
  anchor.setAttribute("aria-label", (place?.title ?? stop.title) + " · " + label);
  parent.append(anchor);
}
