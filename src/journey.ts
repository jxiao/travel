import { appendDiningLink } from "./dining.js";
import { fixedActivity, periods, type Activity, type Booking, type Day, type Edit, type MapConfig, type Place, type SavePlan, type TravelMode, type Trip } from "./models.js";
import type { EditIdea } from "./ideas.js";
import { hotelForNight, scheduleWarnings, tripToday } from "./schedule.js";
import { addressTools, details, directions, displayTimes, formatDate, formatTime, link, longDate, node, panel, routeDate, savedPlaceLink } from "./ui.js";
import { routePanel, type RouteStop } from "./maps.js";
import { stopThumbnail } from "./locations.js";
import { reviewDay } from "./route-review.js";
import { trainingPanel } from "./trip-guides.js";

export const fixed = fixedActivity;
export const scheduled = (plan: Activity) => plan.state !== "skipped" &&
  (plan.state === "booked" || plan.state === "planned" || !["Canceled", "Optional"].includes(plan.status));
export const dayCity = (day: Pick<Day, "city">) => day.city.split(/ · | → /)[0];

function previousDate(date: string) {
  const value = new Date(date + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() - 1);
  return value.toISOString().slice(0, 10);
}

type HotelStop = RouteStop & { label: string; hotel: Booking };

interface DayOptions {
  suggest?: (stop: string) => void;
  maps?: MapConfig;
  edit?: Edit;
  editIdea?: EditIdea;
  change?: SavePlan;
  print?: boolean;
}

function hotelStop(hotel: Booking, kind: "start" | "finish", label: string): HotelStop {
  return { id: kind, title: hotel.title, query: hotel.address ?? hotel.title, kind: "hotel", number: "H",
    inTimeline: true, label, hotel, coordinates: hotel.coordinates };
}

export function nearbyPlaces(trip: Trip, day?: Day) {
  if (!day) return [];
  return trip.places.filter((place) => day.nearby?.includes(place.id) ||
    (place.city && [dayCity(day), ...(day.areas ?? [])].includes(place.city) &&
      day.neighborhoods?.some((name) => place.neighborhood === name || place.neighborhood.split(" / ").includes(name))));
}

function ticketAction(plan: Activity) {
  const booked = plan.state === "booked" || (fixed(plan) && plan.status !== "Fixed event");
  if (!booked || !plan.ticketUrl || !URL.canParse(plan.ticketUrl)) return;
  const ticket = new URL(plan.ticketUrl);
  if (ticket.protocol === "https:" && !ticket.username && !ticket.password) {
    return link("Display tickets", ticket.href, "primary");
  }
}

function minutesSinceMidnight(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function upcoming(trip: Trip, day: Day, plans: Activity[]) {
  const time = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: day.timezone ?? trip.timezone,
  }).format(new Date());
  const now = minutesSinceMidnight(time);
  const ongoing = plans.find(plan => {
    if (!plan.time || !plan.durationMinutes || plan.durationMinutes <= 0) return false;
    const elapsed = now - minutesSinceMidnight(plan.time);
    return elapsed >= 0 && elapsed < plan.durationMinutes;
  });
  if (ongoing) return ongoing;
  const period = time < "12:00" ? "Morning" : time < "17:00" ? "Afternoon" : "Evening";
  return plans.find((plan) => plan.time ? plan.time >= time : periods.indexOf(plan.period) >= periods.indexOf(period));
}

function transportRow(label: string, destination?: string, origin?: string, mode?: TravelMode, note?: string) {
  const row = node("li", "", "journey-leg");
  row.append(node("span", mode === "walking" ? "Walk" : mode === "transit" ? "Transit" : "Travel", "leg-mode"),
    node("strong", label));
  if (note) row.append(node("p", note, "muted"));
  if (destination) row.append(directions(destination, origin, mode, "Check route"));
  return row;
}

function placeFacts(place: Place, booked: boolean) {
  const facts = node("div", "", "place-facts");
  for (const [name, value] of [
    ["Branch", place.branch], ["Type", place.subcategory], ["Cuisine", place.cuisine],
    ["Address", place.address], ["Listed hours", place.hours && [place.hours, place.timezone].filter(Boolean).join(" · ")],
    ["Price guide", place.price ?? place.cost], ["Visit estimate", place.duration],
    ["Queue risk", place.queueRisk], ["Our wait limit", place.waitCap],
    ["Reservations", booked ? undefined : place.reservation], ["Look for", place.wishlist?.join(" · ")],
    ["Try", booked ? undefined : place.order], ["Conditions", place.conditions], ["Walking", place.walking],
    ["Verification", [place.verification, place.verifiedOn && formatDate(place.verifiedOn)].filter(Boolean).join(" · ")],
    ["Notes", place.personalNotes],
  ]) if (value) {
    const row = node("p");
    row.append(node("strong", name + " · "), value);
    facts.append(row);
    if (name === "Address" && place.address) facts.append(addressTools(place.address));
  }
  if (place.photo) {
    const photo = node("img");
    photo.src = place.photo;
    photo.alt = place.title;
    photo.loading = "lazy";
    facts.append(photo);
  }
  if (place.url) facts.append(link("Official information", place.url, "action"));
  if (!booked && place.bookingUrl) facts.append(link("Check booking options", place.bookingUrl, "action"));
  for (const source of place.sources ?? []) facts.append(link(source.title, source.url, "action"));
  return facts;
}

export function placeInfo(place: Place, trip: Trip, booked = false) {
  const info = node("div", "", "place-info");
  if (place.japanese) {
    const name = node("p", place.japanese, "muted");
    name.lang = "ja";
    info.append(name);
  }
  if (!booked && place.notes) info.append(node("p", place.notes));
  info.append(placeFacts(place, booked));
  const refs = trip.references.filter((ref) => ref.place === place.id);
  for (const ref of refs) info.append(link(ref.title, ref.url, "action"));
  for (const id of booked ? [] : place.alternatives ?? []) {
    const alternative = trip.places.find((entry) => entry.id === id);
    if (alternative) info.append(link("Alternative · " + alternative.title, "#place-" + id, "action"));
  }
  return info;
}

function finishRow(stop: HotelStop, print: boolean) {
  const item = node("li", "", "journey-stop hotel-stop");
  item.dataset.stop = stop.id;
  item.append(node("span", "H", "timeline-index hotel"), node("p", stop.label, "stop-time"),
    node("h4", stop.title));
  const checkIn = stop.label === "Check in tonight" ? stop.hotel.checkIn : null;
  if (checkIn) item.append(node("p", "Check-in " + formatTime(checkIn) + " local time", "muted"));
  if (print) {
    if (stop.hotel.address) item.append(node("p", stop.hotel.address, "print-address"));
    return item;
  }
  const actions = node("div", "", "stop-actions");
  actions.append(link("Reservation", "#booking-" + stop.hotel.id, "action"), directions(stop.query));
  item.append(actions);
  return item;
}

export function orderedStops(plans: Activity[], day: Day) {
  return periods.flatMap((period) => {
    const stops = plans.filter((plan) => plan.period === period && scheduled(plan));
    if (!day.protected?.some((window) => window.period === period)) return stops;
    return [...stops.filter(fixed), ...stops.filter((plan) => !fixed(plan))];
  });
}

export function dayView(trip: Trip, day: Day, { maps, edit, editIdea, change, suggest, print = false }: DayOptions = {}) {
  const section = node("article", "", "day-sheet");
  section.id = print ? "print-" + day.date : "day-" + day.date;
  const plans = trip.activities.filter((plan) => plan.date === day.date && plan.status !== "Canceled");
  const ordered = orderedStops(plans, day);
  const skipped = plans.filter((plan) => plan.state === "skipped");
  const optional = plans.filter((plan) => plan.status === "Optional" && !plan.state &&
    !ordered.some((entry) => entry.place && entry.place === plan.place));
  const placeFor = (plan: Activity) => trip.places.find((place) => place.id === plan.place);
  const queryFor = (plan: Activity) => plan.map ?? placeFor(plan)?.address ?? placeFor(plan)?.map;
  const booked = ordered.filter(fixed);
  const hotel = hotelForNight(trip, day.date);
  const start = hotelForNight(trip, previousDate(day.date));
  const ending = hotel && hotelStop(hotel, "finish", hotel.id === start?.id ? "Back tonight" : "Check in tonight");
  const starting = start && hotelStop(start, "start", "Start from");
  const leg = trip.transport.find(({ id }) => id === day.transport);
  const today = !print && tripToday(day.timezone ?? trip.timezone) === day.date;
  const next = today ? upcoming(trip, day, ordered) : null;

  const head = node("header", "", "day-heading");
  head.append(node("p", (today ? "Today · " : "") + formatDate(day.date, longDate) + "  /  " + day.city, "eyebrow"),
    node("h2", day.title, "day-title"));
  if (next) {
    const nextCard = node("aside", "", "day-next");
    const nextText = node("div");
    nextText.append(node("p", "Next up · " + (next.time ? formatTime(next.time) : next.period), "eyebrow"), node("strong", displayTimes(next.title)));
    nextCard.append(nextText);
    const ticket = ticketAction(next);
    if (ticket) nextCard.append(ticket);
    const destination = queryFor(next);
    if (next.booking) nextCard.append(link("Booking details", "#booking-" + next.booking, "action"));
    else if (destination) nextCard.append(directions(destination));
    else if (next === ordered[0] && leg?.destination) nextCard.append(directions(leg.destination, leg.origin, leg.mode, "Check route"));
    head.append(nextCard);
  }
  const dayDetails = details(leg ? "Day details · Transport" : "Day details");
  dayDetails.classList.add("day-details");
  if (day.description) {
    const notes = node("p", displayTimes(day.description));
    if (print) head.append(notes);
    else dayDetails.append(node("h3", "Day notes", "subheading"), notes);
  }
  const facts = node("div", "", "day-facts");
  const stay = node("div");
  stay.append(node("span", "Tonight", "eyebrow"), hotel
    ? link(hotel.title, "#booking-" + hotel.id, "action") : node("strong", "No overnight stay"));
  if (hotel && !print && today) {
    const map = directions(hotel.address ?? hotel.title, undefined, undefined, "Hotel directions");
    map.classList.add("hotel-map");
    stay.append(map);
  }
  facts.append(stay);
  if (booked.length || leg) {
    const key = node("div");
    key.append(node("span", booked.length ? "Fixed commitment" : "Travel leg", "eyebrow"),
      node("strong", booked[0]?.title ?? leg?.title));
    facts.append(key);
  } else {
    const pace = node("div");
    pace.append(node("span", "Pace", "eyebrow"), node("strong", day.pace ?? "Flexible day"));
    facts.append(pace);
  }
  if (print) head.append(facts);
  section.append(head);
  const japanDay = (day.timezone ?? trip.timezone) === "Asia/Tokyo";
  if (!print) {
    const quick = node("div", "", "day-quick-actions");
    if (editIdea) {
      const add = node("button", "Add a stop", "action");
      add.id = "add-stop";
      add.addEventListener("click", () => editIdea({ city: dayCity(day) }, { day }));
      quick.append(add);
    }
    if (japanDay) quick.append(link("Find food", "#places-restaurants-" + day.date, "action"));
    const cities = new Set([dayCity(day), ...(day.areas ?? [])]);
    if (trip.places.some((place) => cities.has(place.city ?? "") && trip.recommendations?.includes(place.id))) {
      quick.append(link("Recommended picks", "#places-recommended-" + day.date, "action"));
    }
    if (day.training) {
      const workout = node("button", "Training", "action");
      workout.addEventListener("click", () => {
        setMode("timeline");
        section.querySelector<HTMLElement>(".training-panel")?.focus();
      });
      quick.append(workout);
    }
    quick.append(link("Saved options", "#places-options-" + day.date, "action"));
    dayDetails.append(node("h3", "Day options", "subheading"), quick);
  }
  const luggage = trip.luggage.find((item) => item.date === day.date);
  const logistics = day.logistics?.map(({ title, notes, url }) => {
    const row = node("div", "", "guide-entry");
    row.append(node("strong", title), node("p", displayTimes(notes)));
    if (url) row.append(link("Official information", url, "action"));
    return row;
  }) ?? [];
  if (luggage) logistics.push(node("p", luggage.title + " · " + luggage.notes, "guide-entry"));
  if (leg && day.logistics && leg.status !== "Booked") {
    const transfer = node("div", "", "guide-entry");
    transfer.append(node("strong", leg.title), node("p", displayTimes(leg.notes)));
    if (leg.destination) transfer.append(directions(leg.destination, leg.origin, leg.mode, "Check route"));
    if (leg.url) transfer.append(link("Operator information", leg.url, "action"));
    logistics.unshift(transfer);
  }
  if (logistics.length) {
    (print ? section : dayDetails).append(node("h3", "Logistics", "subheading"), ...logistics);
  }
  if (!print) section.append(dayDetails);
  for (const warning of scheduleWarnings(trip, day)) section.append(node("p", warning, "notice"));

  const layout = node("div", "", "day-layout");
  const main = node("section", "", "timeline-section");
  const planTitle = node("h3", "The day’s plan", "subheading");
  main.append(planTitle);
  const timeline = node("ol", "", "timeline");
  const timelineRows = new Map<string, HTMLLIElement>();
  const routeStops: RouteStop[] = [];
  const nearby = nearbyPlaces(trip, day).filter((place) => ![...ordered, ...skipped].some((plan) => plan.place === place.id));
  if (starting) {
    const row = finishRow(starting, print);
    timeline.append(row);
    timelineRows.set(starting.id, row);
    routeStops.push(starting);
  }
  if (leg && leg.status !== "Booked" && !day.logistics) timeline.append(transportRow(leg.title, leg.destination, leg.origin, leg.mode, leg.notes));
  let previous = starting?.query;
  let predecessor = starting?.id;
  let number = 0;
  let route: ReturnType<typeof routePanel> | undefined;
  for (const plan of ordered) {
    const query = queryFor(plan);
    const place = placeFor(plan);
    const hint = day.legs?.find(({ to, from }) => to === plan.id && (!from || from === predecessor));
    if (query && previous && query !== previous && (!fixed(plan) || plan.status === "Fixed event")) {
      const connector = transportRow(hint?.label ?? "On to " + (place?.title ?? plan.title), query, previous, hint?.mode, hint?.estimate);
      if (!hint) connector.classList.add("timeline-connector");
      timeline.append(connector);
    }
    const item = node("li", "", "journey-stop");
    item.dataset.stop = plan.id;
    if (!print) {
      item.id = "stop-" + plan.id;
      item.tabIndex = -1;
    }
    number += 1;
    item.append(node("span", String(number), "timeline-index" + (fixed(plan) ? " fixed" : "")));
    const meta = node("p", [plan.time ? formatTime(plan.time) : plan.period, place?.neighborhood, plan.durationEstimate ??
      (plan.durationMinutes ? plan.durationMinutes + " min" : "")].filter(Boolean).join(" · "), "stop-time");
    const label = plan.status === "Fixed event" ? "Fixed event" : fixed(plan) ? "Booked" : plan.state === "booked"
      ? "Marked booked" : plan.reservation ? plan.reservation : plan.status === "Needs booking" ? "Needs booking" : "Proposed";
    meta.append(node("span", label, "commitment"));
    if (plan.moved) meta.append(node("span", "Moved", "commitment"));
    if (plan.priority) meta.append(node("span", "Priority", "commitment priority"));

    const intro = node("div", "", "stop-intro");
    const text = node("div");
    text.append(meta, node("h4", displayTimes(plan.title)));
    appendDiningLink(text, place, plan);
    intro.append(text);
    if (!print) intro.append(stopThumbnail(place?.title ?? plan.title, place?.category));
    item.append(intro);
    const bookedStop = plan.state === "booked" || (fixed(plan) && plan.status !== "Fixed event");
    if (plan.notes) item.append(node("p", displayTimes(plan.notes), "stop-description"));
    else if (!bookedStop && place?.notes) item.append(node("p", place.notes, "stop-description"));
    if (print && place?.address) item.append(node("p", place.address, "print-address"));
    const actions = node("div", "", "stop-actions");
    const ticket = !print && ticketAction(plan);
    if (ticket) actions.append(ticket);
    if (query) {
      actions.append(directions(query));
      if (!print) {
        const show = node("button", "Find on route", "action show-on-route");
        show.addEventListener("click", () => { selectStop(plan.id); setMode("route"); });
        actions.append(show);
      }
      routeStops.push({ id: plan.id, number: String(number), kind: "planned", query, title: displayTimes(plan.title), inTimeline: true, pin: place?.pin, coordinates: place?.coordinates });
      previous = query;
      predecessor = plan.id;
    }
    if (plan.booking) actions.append(link("Booking details", "#booking-" + plan.booking, "action"));
    if (plan.url && !(bookedStop && plan.url === place?.bookingUrl)) actions.append(link("Official information", plan.url, "action"));
    if (!print && place?.id.startsWith("idea:") && place.url) actions.append(savedPlaceLink(place.url));
    if (!print && !fixed(plan) && edit) {
      const move = node("button", "Change plan", "action");
      move.setAttribute("aria-label", "Change plan for " + plan.title);
      move.addEventListener("click", () => edit({ action: "move", activity: plan.id, date: day.date, period: plan.period, title: plan.title }));
      actions.append(move);
    }
    if (suggest && !print) {
      const button = node("button", "Suggest a change", "action");
      button.onclick = () => suggest(plan.id);
      actions.append(details("More", button));
    }
    if (actions.childElementCount) item.append(actions);
    if (place && !print && !place.id.startsWith("idea:")) item.append(details("Place details", placeInfo(place, trip, bookedStop)));
    timeline.append(item);
    timelineRows.set(plan.id, item);
  }
  if (day.downtime || optional.length || nearby.length || !ordered.length || !ordered.some((plan) => plan.period === "Evening")) {
    const freedom = node("li", "", "journey-stop flexible-stop");
    freedom.append(node("span", "○", "timeline-index flexible"), node("p", ordered.length && !ordered.some((plan) => plan.period === "Evening") ? "Evening · Flexible" : "Flexible", "stop-time"),
      node("h4", day.downtime ? "Leave time to rest" : "Leave time to explore"),
      node("p", day.downtime ?? "Take a break or pick something nearby if you feel like it.", "stop-description"));
    if (optional.length && !print) {
      const ideas = node("ul", "", "inline-ideas");
      for (const plan of optional) {
        const item = node("li");
        item.append(node("strong", plan.title));
        appendDiningLink(item, placeFor(plan), plan);
        item.append(node("p", plan.notes));
        if (plan.url) item.append(link("Official information", plan.url, "action"));
        const query = queryFor(plan);
        if (query) item.append(directions(query));
        if (edit) {
          const move = node("button", "Change plan", "action");
          move.addEventListener("click", () => edit({ action: "move", activity: plan.id, date: day.date, period: plan.period, title: plan.title }));
          item.append(move);
        }
        if (suggest) {
          const button = node("button", "Suggest a change", "action");
          button.onclick = () => suggest(plan.id);
          item.append(button);
        }
        ideas.append(item);
      }
      const alternatives = details("Optional ideas (" + optional.length + ")", ideas);
      alternatives.id = "day-optional-ideas";
      freedom.append(alternatives);
    }
    if (nearby.length && !print) {
      const picks = day.nearby?.flatMap((id) => nearby.find((place) => place.id === id) ?? []).slice(0, 8);
      if (picks?.length) {
        const shortlist = node("ul", "", "nearby-shortlist");
        for (const place of picks) {
          const row = node("li");
          row.append(link(place.title, "#place-" + place.id), node("span", place.neighborhood, "muted"));
          shortlist.append(row);
        }
        freedom.append(details("Nearby picks", shortlist));
      }
      freedom.append(link("Explore saved places nearby →", "#places-near-" + day.date, "action"));
    }
    timeline.append(freedom);
  }
  if (ending) {
    if (previous && previous !== ending.query && !leg) {
      timeline.append(transportRow("Back to the hotel", ending.query, previous));
    }
    const row = finishRow(ending, print);
    timeline.append(row);
    timelineRows.set(ending.id, row);
    if (ending.query !== starting?.query) routeStops.push(ending);
  }
  main.append(timeline);
  if (skipped.length && !print) {
    const list = node("ul", "", "inline-ideas");
    for (const plan of skipped) {
      const row = node("li");
      row.append(node("strong", plan.title));
      if (edit) {
        const restore = node("button", "Change skipped stop", "action");
        restore.addEventListener("click", () => edit({ action: "move", activity: plan.id, date: day.date,
          period: plan.period, title: plan.title }));
        row.append(restore);
      }
      list.append(row);
    }
    main.append(details("Skipped (" + skipped.length + ")", list));
  }
  const training = trainingPanel(day, change, print);
  if (training) main.append(training);
  if (!print) main.append(reviewDay(ordered, queryFor, fixed, (plan) => placeFor(plan)?.coordinates));
  layout.append(main);
  section.append(layout);

  let toggle: HTMLDivElement | undefined;
  function setMode(mode: "timeline" | "route") {
    if (!toggle) return;
    layout.dataset.mode = mode;
    for (const button of toggle.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  }

  function selectStop(id: string) {
    for (const [key, row] of timelineRows) row.classList.toggle("selected-stop", id === key);
    route?.select(id);
  }

  if (!print) {
    const seen = new Set(routeStops.map((stop) => stop.query));
    const mapPicks = day.nearby?.length
      ? day.nearby.flatMap((id) => nearby.find((place) => place.id === id) ?? []) : nearby;
    const alternatives: RouteStop[] = [...optional.map((idea) => ({ id: idea.id, title: idea.title, map: queryFor(idea), pin: placeFor(idea)?.pin, coordinates: placeFor(idea)?.coordinates })), ...mapPicks.map((place) => ({ ...place, map: place.address ?? place.map }))]
      .flatMap((place): RouteStop[] => {
        if (!place.map || seen.has(place.map)) return [];
        seen.add(place.map);
        return [{ id: "near-" + place.id, title: place.title, number: "○", kind: "optional", query: place.map, pin: place.pin, coordinates: place.coordinates }];
      });
    route = routePanel({ stops: routeStops, nearby: alternatives, config: maps, area: dayCity(day), onSelect: selectStop, onShow: (id) => {
      setMode("timeline");
      timelineRows.get(id)?.scrollIntoView({ block: "center" });
    } });
    if (nearby.length) route.section.append(link("Browse nearby saved places →", "#places-near-" + day.date, "route-explore action"));
    layout.append(route.section);
    toggle = node("div", "", "view-switch");
    toggle.classList.add("day-view-switch");
    for (const [mode, label] of [["timeline", "Timeline"], ["route", "Map & directions"]] as const) {
      const button = node("button", label);
      button.dataset.mode = mode;
      button.addEventListener("click", () => {
        setMode(mode);
        if (mode === "route") toggle?.scrollIntoView({ block: "start" });
      });
      toggle.append(button);
    }
    section.insertBefore(toggle, layout);
    setMode("timeline");
  }
  return section;
}

export function itinerary(trip: Trip, today: Day | undefined, options: DayOptions) {
  const section = panel("days");
  const controls = node("div", "", "day-controls");
  const select = node("select");
  select.setAttribute("aria-label", "Jump to day");
  select.append(...trip.days.map((day) => new Option(formatDate(day.date, routeDate) + " · " + day.city, day.date)));
  const prev = node("button", "←", "day-arrow");
  prev.setAttribute("aria-label", "Previous day");
  const next = node("button", "→", "day-arrow");
  next.setAttribute("aria-label", "Next day");
  controls.append(prev, select, next);
  const todayShortcut = today && link("Today", "#day-" + today.date, "action today-shortcut");
  if (todayShortcut) controls.append(todayShortcut);
  const body = node("div");
  section.append(controls, body);
  let activeDate: string | undefined;

  function show(date: string) {
    let index = trip.days.findIndex((day) => day.date === date);
    if (index < 0) index = 0;
    const day = trip.days[index];
    if (!day || activeDate === day.date) return;
    activeDate = day.date;
    select.selectedIndex = index;
    const focusedArrow = document.activeElement;
    prev.disabled = index === 0;
    next.disabled = index === trip.days.length - 1;
    if ((focusedArrow === prev && prev.disabled) || (focusedArrow === next && next.disabled)) {
      select.focus({ preventScroll: true });
    }
    if (todayShortcut) {
      if (today?.date === day.date) todayShortcut.setAttribute("aria-current", "date");
      else todayShortcut.removeAttribute("aria-current");
    }
    body.replaceChildren(dayView(trip, day, options));
  }

  function choose(index: number) {
    const day = trip.days[index];
    if (day) location.hash = "day-" + day.date;
  }
  select.addEventListener("change", () => choose(select.selectedIndex));
  prev.addEventListener("click", () => choose(select.selectedIndex - 1));
  next.addEventListener("click", () => choose(select.selectedIndex + 1));
  show(today?.date ?? trip.start);
  return { section, show };
}
