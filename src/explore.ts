import type { Day, Edit, MapConfig, Place, SavePlan, ViewTrip } from "./models.js";
import { nearbyPlaces, placeInfo, scheduled } from "./journey.js";
import { routePanel, type RouteStop } from "./maps.js";
import { details, directions, errorMessage, formatDate, link, node, panel, routeDate } from "./ui.js";

const placeFilters = ["city", "neighborhood", "category"] as const;
type PlaceFilter = (typeof placeFilters)[number];
type Filter = PlaceFilter | "status";

export type ExploreState = Partial<Record<Filter, string>> & {
  search?: string;
  nearby?: boolean;
  mode?: "list" | "map";
};

export interface ExploreOptions {
  nearbyDay?: Day;
  today?: Day;
  maps?: MapConfig;
  edit?: Edit;
  change?: SavePlan;
}

export function explore(trip: ViewTrip, state: ExploreState, { nearbyDay, today, maps, edit, change }: ExploreOptions) {
  const section = panel("places", "Saved places");
  const day = nearbyDay ?? today;
  const nearby = nearbyPlaces(trip, day);
  const controls = node("div", "", "explore-filters");
  const search = node("input");
  search.type = "search";
  search.placeholder = "Search saved places";
  search.setAttribute("aria-label", "Search saved places");
  search.value = state.search ?? "";
  controls.append(search);
  const filterBy = (key: Filter, title: string, options: string[]) => {
    const label = node("label", title);
    const select = node("select");
    select.append(new Option("All " + title.toLowerCase(), ""), ...options.map((option) => new Option(option, option)));
    select.value = state[key] ?? "";
    label.append(select);
    controls.append(label);
    select.addEventListener("change", () => { state[key] = select.value; render(); });
    return select;
  };
  const values = (field: PlaceFilter) => [...new Set(trip.places.map((place) => place[field]).filter((value): value is string => Boolean(value)))].sort();
  const inputs = {
    city: filterBy("city", "Cities", values("city")),
    neighborhood: filterBy("neighborhood", "Neighborhoods", values("neighborhood")),
    category: filterBy("category", "Categories", values("category")),
    status: filterBy("status", "Statuses", ["Priority", "Scheduled", "Unscheduled", "Visited", "Unvisited"]),
  };
  const nearbyFilter = node("label", "", "nearby-toggle");
  const proximity = node("input");
  proximity.type = "checkbox";
  proximity.checked = Boolean(nearbyDay || state.nearby);
  proximity.disabled = !day;
  nearbyFilter.append(proximity, day ? "Near the plan for " + formatDate(day.date, routeDate) : "Nearby filter available from an itinerary day");
  controls.append(nearbyFilter);
  proximity.addEventListener("change", () => { state.nearby = proximity.checked; render(); });
  search.addEventListener("input", () => { state.search = search.value; render(); });

  const switcher = node("div", "", "view-switch explore-switch");
  const listButton = node("button", "List");
  const mapButton = node("button", "Map & directions");
  switcher.append(listButton, mapButton);
  const results = node("p", "", "muted");
  results.setAttribute("aria-live", "polite");
  const body = node("div");
  section.append(controls, switcher, results, body);
  listButton.addEventListener("click", () => { state.mode = "list"; render(); });
  mapButton.addEventListener("click", () => { state.mode = "map"; render(); });

  function render() {
    const query = search.value.trim().toLowerCase();
    const visible = trip.places.filter((place) => {
      const planned = trip.activities.some((plan) => plan.place === place.id && scheduled(plan));
      const visited = trip.visited.includes(place.id);
      const statuses = [planned ? "Scheduled" : "Unscheduled", visited ? "Visited" : "Unvisited"];
      if (place.priority) statuses.push("Priority");
      return placeFilters.every((key) => !inputs[key].value || inputs[key].value === place[key]) &&
        (!inputs.status.value || statuses.includes(inputs.status.value)) &&
        (!proximity.checked || nearby.includes(place)) &&
        [place.title, place.japanese, place.neighborhood, place.notes, place.category, place.wishlist?.join(" ")]
          .filter(Boolean).join(" ").toLowerCase().includes(query);
    });
    results.textContent = visible.length + (visible.length === 1 ? " saved place" : " saved places");
    const map = state.mode === "map";
    listButton.setAttribute("aria-pressed", String(!map));
    mapButton.setAttribute("aria-pressed", String(map));
    body.replaceChildren();
    if (!visible.length) {
      body.append(node("p", "No saved places match. Clear a filter or try a different search.", "notice"));
      return;
    }
    if (map) {
      body.append(routePanel({
        stops: visible.flatMap((place): RouteStop[] => {
          const query = place.address ?? place.map;
          return query ? [{ id: place.id, number: "○", kind: "optional", title: place.title, query, pin: place.pin }] : [];
        }),
        nearby: [], config: maps, onSelect: () => {},
      }).section);
      return;
    }
    const groups = new Map<string, Place[]>();
    for (const place of visible) {
      const city = place.city ?? "Other places";
      const group = groups.get(city);
      if (group) group.push(place);
      else groups.set(city, [place]);
    }
    for (const [city, places] of groups) {
      const group = node("section", "", "place-group");
      group.append(node("h3", city, "subheading"));
      for (const place of places) {
        const plans = trip.activities.filter((plan) => plan.place === place.id && scheduled(plan));
        const visited = trip.visited.includes(place.id);
        const item = node("article", "", "place-list-item");
        const label = [place.neighborhood, place.category, place.priority, visited ? "Visited" : ""].filter(Boolean).join(" · ");
        item.append(node("p", label, "eyebrow"), node("h4", place.title));
        if (place.notes) item.append(node("p", place.notes, "muted"));
        const actions = node("div", "", "stop-actions");
        const query = place.address ?? place.map;
        if (query) actions.append(directions(query));
        for (const plan of plans) actions.append(link("On " + formatDate(plan.date, routeDate), "#day-" + plan.date, "action"));
        if (edit && !plans.length) {
          const add = node("button", "Add to a day", "action");
          add.addEventListener("click", () => edit({ action: "add", place: place.id,
            date: day?.date ?? trip.start, title: place.title, period: "Afternoon" }));
          actions.append(add);
        }
        if (change) {
          const mark = node("button", visited ? "Undo visited" : "Mark visited", "action");
          mark.addEventListener("click", async () => {
            mark.disabled = true;
            try {
              await change({ action: "visit", place: place.id, visited: !visited });
            } catch (error) {
              mark.disabled = false;
              item.append(node("p", errorMessage(error), "notice"));
            }
          });
          actions.append(mark);
        }
        item.append(actions, details("Place details", placeInfo(place, trip)));
        group.append(item);
      }
      body.append(group);
    }
  }
  render();
  return section;
}
