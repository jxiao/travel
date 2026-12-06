import type { EditIdea } from "./ideas.js";
import { details, link, node, panel } from "./ui.js";

interface RestaurantArea {
  label: string;
  city: string;
  path: string;
}

const areas: RestaurantArea[] = [
  { label: "Tokyo", city: "Tokyo", path: "tokyo" },
  { label: "Shinjuku", city: "Tokyo", path: "tokyo/A1304/A130401" },
  { label: "Shibuya", city: "Tokyo", path: "tokyo/A1303/A130301" },
  { label: "Ginza", city: "Tokyo", path: "tokyo/A1301/A130101" },
  { label: "Asakusa", city: "Tokyo", path: "tokyo/A1311/A131102" },
  { label: "Hakone", city: "Hakone", path: "kanagawa/A1410/A141001" },
  { label: "Kyoto", city: "Kyoto", path: "kyoto" },
  { label: "Osaka", city: "Osaka", path: "osaka" },
  { label: "Nara", city: "Nara", path: "nara" },
];

const cuisines = [
  ["Any cuisine", ""], ["Ramen", "ramen"], ["Sushi", "sushi"], ["Izakaya", "izakaya"],
  ["Tempura", "tempura"], ["Tonkatsu", "tonkatsu"], ["Cafés", "cafe"],
];

function matchingArea(value: string) {
  const parts = value.split(/ · | → /);
  return areas.find(({ label }) => label.toLowerCase() === parts.at(-1)?.toLowerCase()) ??
    areas.find(({ label }) => label.toLowerCase() === parts[0].toLowerCase());
}

export function restaurants(hint: string, editIdea?: EditIdea) {
  const section = panel("restaurants", "Find restaurants");
  const area = node("select");
  area.append(...areas.map(({ label }) => new Option(label, label)));
  area.value = matchingArea(hint)?.label ?? areas[0].label;
  const areaLabel = node("label", "Area");
  areaLabel.append(area);
  const cuisine = node("select");
  cuisine.append(...cuisines.map(([label, value]) => new Option(label, value)));
  const cuisineLabel = node("label", "Cuisine");
  cuisineLabel.append(cuisine);
  const filters = node("div", "", "restaurant-filters");
  filters.append(areaLabel, cuisineLabel);
  const search = link("See ratings on Tabelog", "https://tabelog.com/en/", "primary");
  const updateLink = () => {
    const selected = matchingArea(area.value) ?? areas[0];
    const path = cuisine.value ? "rstLst/" + cuisine.value + "/" : "rstLst/";
    search.href = new URL(selected.path + "/" + path + "?SrtT=rt", "https://tabelog.com/en/").href;
  };
  area.addEventListener("change", updateLink);
  cuisine.addEventListener("change", updateLink);
  updateLink();
  const actions = node("div", "", "toolbar");
  actions.append(search);
  if (editIdea) {
    const save = node("button", "Save a restaurant");
    save.addEventListener("click", () => editIdea({ city: matchingArea(area.value)?.city ?? "" }, true));
    actions.append(save);
  }
  section.append(filters, actions, details("How Tabelog rates restaurants", node("p",
    "Tabelog uses a weighted score from diner reviews. It describes scores from roughly 3.5 to 4.0 as popular with many users. Check recent reviews and opening hours on the listing."),
    link("Tabelog’s ratings guide", "https://tabelog.com/en/help/score/")));
  return section;
}
