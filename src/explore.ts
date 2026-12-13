import type { Day, Edit, MapConfig, Place, SavePlan, ViewTrip } from "./models.js";
import type { EditIdea } from "./ideas.js";
import { stopThumbnail } from "./locations.js";
import { dayCity, nearbyPlaces, placeInfo, scheduled } from "./journey.js";
import { routePanel, type RouteStop } from "./maps.js";
import { details, directions, errorMessage, formatDate, link, node, panel, routeDate, savedPlaceLink } from "./ui.js";

const placeFilters = ["city", "neighborhood", "category", "priority", "cost", "queueRisk", "reservationRequirement"] as const;
type PlaceFilter = (typeof placeFilters)[number];
type Filter = PlaceFilter | "status";

export type ExploreState = Partial<Record<Filter, string>> & {
  search?: string;
  nearby?: boolean;
  recommended?: boolean;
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
  placeId?: string;
  foodOnly?: boolean;
}

export function explore(trip: ViewTrip, state: ExploreState, { nearbyDay, fromDay, today, maps, edit, change, editIdea, placeId, foodOnly }: ExploreOptions) {
  const section = panel("places");
  const head = node("div", "", "explore-heading");
  head.append(node("h2", foodOnly ? "Food & drink" : fromDay && !nearbyDay ? "Saved options" : "Saved places", "section-title"));
  if (editIdea) {
    const add = node("button", "Save an idea", "primary");
    add.id = "add-idea";
    add.addEventListener("click", () => editIdea({ city: state.city || (nearbyDay ? dayCity(nearbyDay) : "") }));
    head.append(add);
  }
  section.append(head);
  if (foodOnly) {
    section.append(node("p", "Prices and queue risk are planning guides. Wait caps are your preferences.", "muted"),
      link("Search restaurants by area", "#places-discover" + (fromDay ? "-" + fromDay.date : ""), "action"));
  }
  const foodCategories = new Set(["Food", "Ramen", "Sushi", "Japanese food", "Matcha", "Market", "Bar"]);
  const library = foodOnly ? trip.places.filter((place) => foodCategories.has(place.category)) : trip.places;
  const recommended = new Set(trip.recommendations);
  const ideas = new Map(trip.ideas?.map((idea) => [idea.id, idea]));
  const pageSize = 8;
  let displayLimit = pageSize;
  const day = nearbyDay ?? fromDay ?? today;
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
    if (options.length) controls.append(label);
    select.addEventListener("change", () => { state[key] = select.value; displayLimit = pageSize; render(); });
    return select;
  };
  const values = (field: PlaceFilter) => [...new Set(library.map((place) => place[field]).filter((value): value is string => Boolean(value)))].sort();
  const inputs = {
    city: filterBy("city", "Cities", values("city")),
    neighborhood: filterBy("neighborhood", "Neighborhoods", values("neighborhood")),
    category: filterBy("category", "Categories", values("category")),
    priority: filterBy("priority", "Priorities", values("priority")),
    cost: filterBy("cost", "Price bands", values("cost")),
    queueRisk: filterBy("queueRisk", "Queue risks", values("queueRisk")),
    reservationRequirement: filterBy("reservationRequirement", "Booking policies", values("reservationRequirement")),
    status: filterBy("status", "Statuses", ["Priority", "Scheduled", "Unscheduled", "Booked", "Visited", "Unvisited", "Skipped", "Moved"]),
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
  const recommendations = node("button", "Recommended");
  quick.append(all, unscheduled);
  if (library.some(({ id }) => recommended.has(id))) quick.insertBefore(recommendations, unscheduled);
  const chooseStatus = (status: string, shortlist = false) => {
    inputs.status.value = status;
    state.status = status;
    state.recommended = shortlist;
    displayLimit = pageSize;
    render();
  };
  all.addEventListener("click", () => chooseStatus(""));
  unscheduled.addEventListener("click", () => chooseStatus("Unscheduled"));
  recommendations.addEventListener("click", () => chooseStatus("", true));
  const mapButton = node("button", "Map");
  const results = node("p", "", "muted");
  results.setAttribute("aria-live", "polite");
  const body = node("div");
  const plansByPlace = new Map<string, typeof trip.activities>();
  for (const activity of trip.activities) {
    if (!activity.place) continue;
    const entries = plansByPlace.get(activity.place) ?? [];
    entries.push(activity);
    plansByPlace.set(activity.place, entries);
  }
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
    state.search = search.value = "";
    state.mode = "list";
    state.nearby = proximity.checked = false;
    state.recommended = false;
    displayLimit = pageSize;
    render();
  });
  controls.append(reset);
  section.append(search);
  const area = inputs.city.closest("label");
  if (area && (inputs.city.options.length > 2 || inputs.city.value)) section.append(area);
  if (day) section.append(nearbyFilter);
  section.append(viewControls, advanced, resultsRow, body);
  mapButton.addEventListener("click", () => {
    state.mode = state.mode === "map" ? "list" : "map";
    render();
  });

  function render() {
    const query = search.value.trim().toLowerCase();
    const visible = library.filter((place) => {
      const plans = plansByPlace.get(place.id) ?? [];
      const planned = plans.some(scheduled);
      const visited = trip.visited.includes(place.id);
      const statuses = [planned ? "Scheduled" : "Unscheduled", visited ? "Visited" : "Unvisited"];
      if (place.priority) statuses.push("Priority");
      if (plans.some((plan) => plan.state === "booked" || plan.status === "Booked")) statuses.push("Booked");
      if (plans.some((plan) => plan.state === "skipped")) statuses.push("Skipped");
      if (plans.some((plan) => plan.moved)) statuses.push("Moved");
      return placeFilters.every((key) => !inputs[key].value || inputs[key].value === place[key]) &&
        (!state.recommended || recommended.has(place.id)) &&
        (!inputs.status.value || statuses.includes(inputs.status.value)) &&
        (!proximity.checked || nearby.includes(place)) &&
        [place.title, place.branch, place.japanese, place.city, place.neighborhood, place.notes, place.category, place.subcategory, place.wishlist?.join(" ")]
          .filter(Boolean).join(" ").toLowerCase().includes(query);
    });
    results.textContent = visible.length + (visible.length === 1 ? " saved place" : " saved places");
    allCities.hidden = !fromDay || !inputs.city.value || inputs.status.value !== "Unscheduled";
    const map = state.mode === "map";
    all.setAttribute("aria-pressed", String(!state.recommended && !inputs.status.value));
    unscheduled.setAttribute("aria-pressed", String(!state.recommended && inputs.status.value === "Unscheduled"));
    recommendations.setAttribute("aria-pressed", String(Boolean(state.recommended)));
    const filterLabels = [...placeFilters.map((key) => inputs[key].value),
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
        return query ? [{ id: place.id, number: "○", kind: "optional", title: place.title, query, pin: place.pin, coordinates: place.coordinates }] : [];
      });
      if (stops.length) body.append(routePanel({ stops, nearby: [], config: maps, onSelect: () => {} }).section);
      if (stops.length !== visible.length) body.append(node("p", "Turn off Map to see ideas without a location.", "muted"));
      return;
    }
    const groups = new Map<string, Place[]>();
    const order = (place: Place) => place.id === placeId || place.id === state.recentPlace ? 0 :
      recommended.has(place.id) ? 1 : ideas.has(place.id) ? 2 : 3;
    const cityOrder = ["Tokyo", "Hakone", "Kyoto", "Nara", "Osaka"];
    const cityRank = (place: Place) => Math.max(0, cityOrder.indexOf(place.city ?? "") + 1) || cityOrder.length + 1;
    const byArea = (a: Place, b: Place) => cityRank(a) - cityRank(b) ||
      a.neighborhood.localeCompare(b.neighborhood) || a.title.localeCompare(b.title);
    for (const place of visible.sort((a, b) => order(a) - order(b) || byArea(a, b)).slice(0, displayLimit)) {
      const city = place.city ?? "Other places";
      const group = groups.get(city);
      if (group) group.push(place);
      else groups.set(city, [place]);
    }
    for (const [city, places] of groups) {
      const group = node("section", "", "place-group");
      group.append(node("h3", city, "subheading"));
      for (const place of places) {
        const placePlans = plansByPlace.get(place.id) ?? [];
        const plans = placePlans.filter(scheduled);
        const optionalPlan = placePlans.find((plan) => plan.status === "Optional" && !plan.state);
        const skippedPlan = placePlans.find((plan) => plan.state === "skipped");
        const visited = trip.visited.includes(place.id);
        const item = node("article", "", "place-list-item");
        const idea = ideas.get(place.id);
        item.id = (idea ? "idea-" : "place-") + place.id;
        item.tabIndex = -1;
        const label = [recommended.has(place.id) ? "Recommended" : "", place.neighborhood, place.category, place.subcategory, place.priority,
          visited ? "Visited" : "", plans.some((plan) => plan.state === "booked") ? "Marked booked" : "",
          skippedPlan && !plans.length ? "Skipped" : "", place.verification === "Needs verification" ? "Research lead" : ""]
          .filter(Boolean).join(" · ");
        const intro = node("div", "", "stop-intro");
        const copy = node("div");
        if (label) copy.append(node("p", label, "eyebrow"));
        copy.append(node("h4", place.title));
        if (recommended.has(place.id) && place.japanese) {
          const localName = node("p", place.japanese, "muted");
          localName.lang = "ja";
          copy.append(localName);
        }
        if (place.notes) copy.append(node("p", place.notes, "muted place-note"));
        intro.append(copy, stopThumbnail(place.title, place.category));
        item.append(intro);
        const actions = node("div", "", "stop-actions");
        const query = place.address ?? place.map;
        if (query) actions.append(directions(query));
        if (idea?.url) actions.append(savedPlaceLink(idea.url));
        if (recommended.has(place.id) && place.bookingUrl) actions.append(link("Check reservations", place.bookingUrl, "action"));
        for (const plan of plans) actions.append(link("On " + formatDate(plan.date, routeDate), "#day-" + plan.date, "action"));
        if (optionalPlan && !plans.length) actions.append(link("Optional on " + formatDate(optionalPlan.date, routeDate), "#day-" + optionalPlan.date, "action"));
        if (skippedPlan && edit) {
          const restore = node("button", "Change skipped stop", "action");
          restore.addEventListener("click", () => edit({ action: "move", activity: skippedPlan.id, date: skippedPlan.date,
            title: skippedPlan.title, period: skippedPlan.period }));
          actions.append(restore);
        }
        if (edit && !plans.length && !optionalPlan?.madeOptional && !skippedPlan) {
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
        if (!idea) {
          const info = details("Place details", placeInfo(place, trip));
          info.open = place.id === placeId;
          item.append(info);
        }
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
