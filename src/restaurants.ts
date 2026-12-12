import type { EditIdea } from "./ideas.js";
import { dayCity } from "./journey.js";
import type { Day } from "./models.js";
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
  { label: "Kanda", city: "Tokyo", path: "tokyo/A1310/A131002" },
  { label: "Harajuku", city: "Tokyo", path: "tokyo/A1306/A130601" },
  { label: "Omotesando", city: "Tokyo", path: "tokyo/A1306/A130602" },
  { label: "Shimokitazawa", city: "Tokyo", path: "tokyo/A1318/A131802" },
  { label: "Hakone", city: "Hakone", path: "kanagawa/A1410/A141001" },
  { label: "Kyoto", city: "Kyoto", path: "kyoto" },
  { label: "Higashiyama / Gion", city: "Kyoto", path: "kyoto/A2601/A260301" },
  { label: "Osaka", city: "Osaka", path: "osaka" },
  { label: "Shinsaibashi", city: "Osaka", path: "osaka/A2701/A270201" },
  { label: "Namba / Dotonbori", city: "Osaka", path: "osaka/A2701/A270202" },
  { label: "Nara", city: "Nara", path: "nara" },
];

const cuisines = [
  ["Any cuisine", ""], ["Ramen", "ramen"], ["Sushi", "sushi"], ["Izakaya", "izakaya"],
  ["Tempura", "tempura"], ["Tonkatsu", "tonkatsu"], ["Cafés", "cafe"],
];

const diningIdeas = [
  { area: "Shibuya", title: "Hayashi", score: "3.77", notes: "A destination ramen counter with a short menu. Check the opening days and have a backup if there’s a line.",
    url: "https://tabelog.com/en/tokyo/A1303/A130301/13003367/" },
  { area: "Shimokitazawa", title: "Hiroeya", score: "3.44", notes: "A family-run neighborhood diner with soba, curry udon, rice bowls, and ramen.",
    url: "https://tabelog.com/en/tokyo/A1318/A131802/13067768/", context: "https://deeptokyo.jp/en/spot/food_gourmet/11974/" },
  { area: "Asakusa", title: "Asakusa Ramen Yoroiya", score: "3.65", notes: "A father-and-son shop by Sensō-ji with yuzu-scented shoyu ramen.",
    url: "https://tabelog.com/en/tokyo/A1311/A131102/13003715/", context: "https://www.youtube.com/watch?v=M_MxKWpmn5k" },
];

function startingArea(day?: Day) {
  if (day) {
    const city = dayCity(day);
    const nearby = [...day.city.split(" · ").slice(1), ...(day.neighborhoods ?? [])];
    for (const name of nearby) {
      const area = areas.find((area) => area.city === city && area.label.split(" / ").includes(name));
      if (area) return area;
    }
    const cityArea = areas.find(({ label }) => label === city);
    if (cityArea) return cityArea;
  }
  return areas[0];
}

export function restaurants(day?: Day, editIdea?: EditIdea) {
  const section = panel("restaurants", "Find restaurants");
  const area = node("select");
  area.append(...areas.map(({ label }) => new Option(label, label)));
  area.value = startingArea(day).label;
  const areaLabel = node("label", "Area");
  areaLabel.append(area);
  const cuisine = node("select");
  cuisine.append(...cuisines.map(([label, value]) => new Option(label, value)));
  const cuisineLabel = node("label", "Cuisine");
  cuisineLabel.append(cuisine);
  const filters = node("div", "", "restaurant-filters");
  filters.append(areaLabel, cuisineLabel);
  const search = link("See ratings on Tabelog", "https://tabelog.com/en/", "primary");
  const picks = node("section", "", "dining-picks");
  const updateLink = () => {
    const selected = areas.find(({ label }) => label === area.value) ?? areas[0];
    const path = cuisine.value ? "rstLst/" + cuisine.value + "/" : "rstLst/";
    search.href = new URL(selected.path + "/" + path + "?SrtT=rt", "https://tabelog.com/en/").href;
    const matches = ["", "ramen"].includes(cuisine.value) ? diningIdeas.filter((idea) => selected.label === "Tokyo" || idea.area === selected.label) : [];
    picks.replaceChildren();
    picks.hidden = !matches.length;
    if (matches.length) {
      picks.append(node("h3", "A few places to try"), node("p", "Tabelog ratings checked December 6, 2026.", "muted"));
      for (const idea of matches) {
        const card = node("article", "", "card");
        card.append(node("p", idea.area, "eyebrow"), node("h4", idea.title), node("p", idea.notes));
        const links = node("div", "", "stop-actions");
        links.append(link(idea.score + " on Tabelog", idea.url, "action"));
        if (idea.context) links.append(link("About the shop", idea.context, "action"));
        if (editIdea) {
          const save = node("button", "Save for later", "action");
          save.addEventListener("click", () => editIdea({ title: idea.title, city: "Tokyo", notes: idea.notes, url: idea.url }, { fromTabelog: true }));
          links.append(save);
        }
        card.append(links);
        picks.append(card);
      }
    }
  };
  area.addEventListener("change", updateLink);
  cuisine.addEventListener("change", updateLink);
  updateLink();
  const actions = node("div", "", "toolbar");
  actions.append(search);
  if (editIdea) {
    const save = node("button", "Save a restaurant");
    save.addEventListener("click", () => editIdea({ city: areas.find(({ label }) => label === area.value)?.city ?? "" }, { fromTabelog: true }));
    actions.append(save);
  }
  section.append(filters, actions, picks, details("How Tabelog rates restaurants", node("p",
    "Tabelog uses a weighted score from diner reviews. It describes scores from roughly 3.5 to 4.0 as popular with many users. Check recent reviews and opening hours on the listing."),
    link("Tabelog’s ratings guide", "https://tabelog.com/en/help/score/")));
  return section;
}
