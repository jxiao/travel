import type { Day, Edit, MapConfig, Place, SavePlan, ViewTrip } from "./models.js";
import type { EditIdea } from "./ideas.js";
import { stopThumbnail } from "./locations.js";
import { dayCity, nearbyPlaces, placeInfo, scheduled } from "./journey.js";
import { routePanel, type RouteStop } from "./maps.js";
import { details, directions, errorMessage, formatDate, link, node, panel, routeDate, savedPlaceLink } from "./ui.js";

const placeFilters = ["city", "neighborhood", "category"] as const;
type PlaceFilter = (typeof placeFilters)[number];
type Filter = PlaceFilter | "status";

export type ExploreState = Partial<Record<Filter, string>> & {
  search?: string;
  nearby?: boolean;
  mode?: "list" | "map";
  filtersOpen?: boolean;
  recentPlace?: string;
};

export interface ExploreOptions {
  nearbyDay?: Day;
  fromDay?: Day;
  today?: Day;
  maps?: MapConfig;
  edit?: Edit;
  change?: SavePlan;
  editIdea?: EditIdea;
}

export function explore(trip: ViewTrip, state: ExploreState, { nearbyDay, fromDay, today, maps, edit, change, editIdea }: ExploreOptions) {
  const section = panel("places");
  const head = node("div", "", "explore-heading");
  head.append(node("h2", fromDay && !nearbyDay ? "Saved options" : "Saved places", "section-title"));
  if (editIdea) {
    const add = node("button", "Save an idea", "primary");
    add.id = "add-idea";
    add.addEventListener("click", () => editIdea({ city: state.city || (nearbyDay ? dayCity(nearbyDay) : "") }));
    head.append(add);
  }
  section.append(head);
  const ideas = new Map(trip.ideas?.map((idea) => [idea.id, idea]));
  const pageSize = 8;
  let displayLimit = pageSize;
  const day = fromDay ?? today;
  const nearby = nearbyPlaces(trip, day);
  const controls = node("div", "", "explore-filters");
  const search = node("input");
  search.type = "search";
  search.placeholder = "Search saved places";
  search.setAttribute("aria-label", "Search saved places");
  search.value = state.search ?? "";
  const filterBy = (key: Filter, title: string, options: string[]) => {
    const label = node("label", title);
    const select = node("select");
    const current = state[key];
    if (current && !options.includes(current)) options = [...options, current];
    select.append(new Option("All " + title.toLowerCase(), ""), ...options.map((option) => new Option(option, option)));
    select.value = current ?? "";
    label.append(select);
    controls.append(label);
    select.addEventListener("change", () => { state[key] = select.value; displayLimit = pageSize; render(); });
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
  proximity.checked = state.nearby ?? Boolean(nearbyDay);
  proximity.disabled = !day;
  nearbyFilter.append(proximity, day ? "Near the plan for " + formatDate(day.date, routeDate) : "Nearby filter available from an itinerary day");
  controls.append(nearbyFilter);
  proximity.addEventListener("change", () => { state.nearby = proximity.checked; displayLimit = pageSize; render(); });
  search.addEventListener("input", () => { state.search = search.value; displayLimit = pageSize; render(); });

  const viewControls = node("div", "", "explore-view-controls");
  const quick = node("div", "", "view-switch");
  const all = node("button", "All saved");
  const unscheduled = node("button", "Unscheduled");
  quick.append(all, unscheduled);
  const chooseStatus = (status: string) => {
    inputs.status.value = status;
    state.status = status;
    displayLimit = pageSize;
    render();
  };
  all.addEventListener("click", () => chooseStatus(""));
  unscheduled.addEventListener("click", () => chooseStatus("Unscheduled"));
  const mapButton = node("button", "Map");
  const results = node("p", "", "muted");
  results.setAttribute("aria-live", "polite");
  const body = node("div");
  const allCities = link("See all cities", "#places-ideas", "action");
  const resultsRow = node("div", "", "explore-results");
  resultsRow.append(results, allCities);
  viewControls.append(quick, mapButton);
  const advanced = details("Filters", controls);
  advanced.open = Boolean(state.filtersOpen);
  advanced.addEventListener("toggle", () => { state.filtersOpen = advanced.open; });
  const reset = node("button", "Clear filters", "action");
  reset.addEventListener("click", () => {
    for (const key of [...placeFilters, "status"] as const) {
      inputs[key].value = "";
      state[key] = "";
    }
    state.nearby = proximity.checked = false;
    displayLimit = pageSize;
    render();
  });
  controls.append(reset);
  section.append(search, viewControls, advanced, resultsRow, body);
  mapButton.addEventListener("click", () => {
    state.mode = state.mode === "map" ? "list" : "map";
    render();
  });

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
    allCities.hidden = !fromDay || !inputs.city.value || inputs.status.value !== "Unscheduled";
    const map = state.mode === "map";
    all.setAttribute("aria-pressed", String(!inputs.status.value));
    unscheduled.setAttribute("aria-pressed", String(inputs.status.value === "Unscheduled"));
    const filterLabels = [inputs.city.value, inputs.neighborhood.value, inputs.category.value,
      inputs.status.value !== "Unscheduled" ? inputs.status.value : "", proximity.checked ? "Nearby" : ""].filter(Boolean);
    advanced.querySelector("summary")!.textContent = ["Filters", ...filterLabels].join(" · ");
    mapButton.setAttribute("aria-pressed", String(map));
    body.replaceChildren();
    if (!visible.length) {
      const searching = query || placeFilters.some((key) => inputs[key].value) || proximity.checked;
      body.append(node("p", searching ? "No saved places match. Try a different search or clear the filters." :
        inputs.status.value === "Unscheduled" ? "Nothing unscheduled yet." : "No saved places to show.", "empty-state"));
      if (allCities.hidden && inputs.city.value && !query && inputs.status.value === "Unscheduled") {
        body.append(link("See all unscheduled places", "#places-ideas", "action"));
      }
      return;
    }
    if (map) {
      const stops = visible.flatMap((place): RouteStop[] => {
        const query = place.address ?? place.map;
        return query ? [{ id: place.id, number: "○", kind: "optional", title: place.title, query, pin: place.pin }] : [];
      });
      if (stops.length) body.append(routePanel({ stops, nearby: [], config: maps, onSelect: () => {} }).section);
      if (stops.length !== visible.length) body.append(node("p", "Turn off Map to see ideas without a location.", "muted"));
      return;
    }
    const groups = new Map<string, Place[]>();
    const order = (place: Place) => place.id === state.recentPlace ? 0 : ideas.has(place.id) ? 1 : 2;
    for (const place of visible.sort((a, b) => order(a) - order(b)).slice(0, displayLimit)) {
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
        const optionalPlan = trip.activities.find((plan) => plan.place === place.id && plan.madeOptional);
        const visited = trip.visited.includes(place.id);
        const item = node("article", "", "place-list-item");
        const idea = ideas.get(place.id);
        if (idea) {
          item.id = "idea-" + place.id;
          item.tabIndex = -1;
        }
        const label = [place.neighborhood, place.category, place.priority, visited ? "Visited" : ""].filter(Boolean).join(" · ");
        const intro = node("div", "", "stop-intro");
        const copy = node("div");
        if (label) copy.append(node("p", label, "eyebrow"));
        copy.append(node("h4", place.title));
        if (place.notes) copy.append(node("p", place.notes, "muted place-note"));
        intro.append(copy, stopThumbnail(place.title, place.category));
        item.append(intro);
        const actions = node("div", "", "stop-actions");
        const query = place.address ?? place.map;
        if (query) actions.append(directions(query));
        if (idea?.url) actions.append(savedPlaceLink(idea.url));
        for (const plan of plans) actions.append(link("On " + formatDate(plan.date, routeDate), "#day-" + plan.date, "action"));
        if (optionalPlan && !plans.length) actions.append(link("Optional on " + formatDate(optionalPlan.date, routeDate), "#day-" + optionalPlan.date, "action"));
        if (edit && !plans.length && !optionalPlan) {
          const add = node("button", "Add to a day", "action");
          add.setAttribute("aria-label", "Add " + place.title + " to a day");
          add.addEventListener("click", () => edit({ action: "add", place: place.id,
            date: idea ? fromDay?.date ?? "" : day?.date ?? trip.start, title: place.title, period: "Afternoon" }));
          actions.append(add);
        }
        if (editIdea && idea) {
          const changeIdea = node("button", "Edit", "action");
          changeIdea.setAttribute("aria-label", "Edit " + place.title);
          changeIdea.addEventListener("click", () => editIdea(idea));
          actions.append(changeIdea);
        }
        if (change && (!idea || plans.length > 0 || visited)) {
          const mark = node("button", visited ? "Undo visited" : "Mark visited", "action");
          mark.setAttribute("aria-label", (visited ? "Undo visited for " : "Mark visited: ") + place.title);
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
        if (actions.childElementCount) item.append(actions);
        if (!idea) item.append(details("Place details", placeInfo(place, trip)));
        group.append(item);
      }
      body.append(group);
    }
    if (visible.length > displayLimit) {
      const more = node("button", "Show " + Math.min(pageSize, visible.length - displayLimit) + " more places", "more-places");
      more.addEventListener("click", () => {
        displayLimit += pageSize;
        render();
        body.querySelector<HTMLElement>(".more-places")?.focus({ preventScroll: true });
      });
      body.append(more);
    }
  }
  render();
  return section;
}
