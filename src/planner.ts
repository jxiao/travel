import { bookingMoment, bookingWindows, type BookingWindow } from "./booking-windows.js";
import { deviceUpdates } from "./device-updates.js";
import { feedbackTools } from "./feedback.js";
import { connectApi, type Api } from "./api.js";
import {
  periods, type Amount, type AppConfig, type Booking, type ChatReply, type ChatTurn, type Day, type EditDraft,
  type LocalTime, type PlanUpdate, type SavePlan, type SharedPlan, type Trip, type ViewTrip,
} from "./models.js";
import { hotelForNight, scheduleWarnings, tripToday } from "./schedule.js";
import { dayCity, dayView, fixed, itinerary, orderedStops, scheduled } from "./journey.js";
import { travelGuides } from "./trip-guides.js";
import { explore, type ExploreOptions, type ExploreState } from "./explore.js";
import { ideaDialog, type EditIdea } from "./ideas.js";
import { restaurants } from "./restaurants.js";
import { tripChat } from "./chat.js";
import { offlineStatus, hasOfflineCopy, offlineSettings, showOfflineTrip } from "./offline.js";
import { $, addressTools, details, directions, errorMessage, formatDate, formatTime, icon, link, longDate, node, panel, routeDate, tag } from "./ui.js";

const sections = [
  ["days", "Itinerary", "calendar"], ["places", "Explore", "compass"], ["trip", "Trip", "ticket"],
] as const;

let planNoticeTimer: ReturnType<typeof setTimeout>;
function announcePlan(message: string) {
  const notice = $("plan-status");
  notice.textContent = message;
  clearTimeout(planNoticeTimer);
  planNoticeTimer = setTimeout(() => { notice.textContent = ""; }, 4500);
}

function timeLabel(point: LocalTime) {
  const airportZones: Partial<Record<string, string>> = { "Asia/Tokyo": "Japan time", "America/New_York": "New York time" };
  const zone = airportZones[point.zone] ?? point.zone;
  return `${formatDate(point.date)} · ${formatTime(point.time)} ${zone}`;
}

function formatMoney({ currency, amount }: Amount) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code" }).format(amount);
}

function openTasks(trip: Trip) {
  return trip.tasks.filter((task) => task.status === "Open");
}

function windowId(activityId: string) {
  return "window-" + encodeURIComponent(activityId);
}

function overview(trip: ViewTrip, windows: BookingWindow[]) {
  const section = panel("overview");
  section.append(node("h1", "Trip overview", "section-title"));
  const dates = formatDate(trip.days[0]?.date ?? trip.start, routeDate) + " – " + formatDate(trip.end);
  section.append(node("p", trip.name + " · " + dates, "overview-dates"));
  if (trip.subtitle) section.append(node("p", trip.subtitle));

  const route: string[] = [];
  const stays = trip.bookings.filter(b => b.kind === "Hotel" && b.status === "Booked" && b.start && b.end)
    .sort((a, b) => a.start!.localeCompare(b.start!));
  const visits = new Set<string>();
  const overnightCities = new Set(stays.map(stay => stay.city));
  for (const day of trip.days) {
    const stops = day.city.split(" → ").map(part => dayCity({city: part})).filter(Boolean);
    for (const city of [...stops, ...(day.areas ?? [])]) {
      if (!overnightCities.has(city) && hotelForNight(trip, day.date)) visits.add(city);
    }
    for (const city of stops) {
      if (city !== route.at(-1)) route.push(city);
    }
  }
  if (route.length) section.append(node("p", route.join(" → "), "trip-route"));
  const featured = trip.highlights?.filter(h => h.featured === true);
  if (featured?.length === 1) {
    const [highlight] = featured;
    const index = trip.days.findIndex(day => day.date === highlight.date);
    if (index >= 0) {
      const focus = node("p");
      focus.append(link(highlight.title + " · " + formatDate(highlight.date, routeDate), "#day-" + highlight.date));
      const context = [trip.days[index - 1], trip.days[index + 1]]
        .filter(day => day?.pace)
        .map(day => formatDate(day.date, routeDate) + " · " + day.pace);
      if (context.length) focus.append(node("span", context.join(" / "), "booking-timing"));
      section.append(focus);
    }
  }
  const lodging = details(stays.length ? "Booked stays · " + stays.length : "Overnight stays");
  for (const stay of stays) {
    lodging.append(link(formatDate(stay.start!, routeDate) + " – " + formatDate(stay.end!, routeDate) +
      " · " + [stay.city, stay.title].filter(Boolean).join(" · "), "#booking-" + stay.id, "list-link"));
  }
  if (!stays.length) lodging.append(node("p", "No booked stays recorded."));
  else {
    const cities = [...new Set(stays.map(s => s.city).filter(Boolean))];
    if (cities.length) lodging.querySelector("summary")!.textContent = "Staying in " + cities.join(" · ");
  }
  section.append(lodging);
  if (visits.size) section.append(node("p", "Day visits · " + [...visits].join(" · "), "overview-dates"));

  const prep = node("section", "", "trip-prep");
  prep.append(node("h3", "Prepare", "subheading"));
  if (windows.length) {
    const upcoming = windows.filter(w => !w.pastVisit);
    const known = upcoming.find(w => Number.isFinite(w.firstAction));
    const uncertain = upcoming.find(w => !Number.isFinite(w.firstAction) && w.activity.whenToBook) ??
      upcoming.find(w => !Number.isFinite(w.firstAction));
    for (const entry of [known, uncertain]) {
      if (!entry) continue;
      const item = link("", "#" + windowId(entry.activity.id), "list-link");
      item.append(node("strong", (entry.optional ? "Optional · " : "Needs booking · ") + entry.activity.title),
        node("span", entry.nextAction, "booking-timing"));
      prep.append(item);
    }
    prep.append(link("All booking windows (" + windows.length + ")", "#booking-queue", "action"));
  }
  const task = openTasks(trip).filter(t => !t.bookingActivity || windows.some(w => w.activity.id === t.bookingActivity))
    .sort((a,b) => (a.deadline ? bookingMoment(a.deadline).time ?? Infinity : Infinity) -
      (b.deadline ? bookingMoment(b.deadline).time ?? Infinity : Infinity))[0];
  prep.append(link(task ? "Checklist · " + task.title + (task.deadline ? " · Due " + bookingMoment(task.deadline).label : "") :
    "Planning checklist", "#tasks", "list-link"));
  if (hasGuides(trip)) prep.append(link("Transport & travel guides", "#logistics", "list-link"));
  section.append(prep);

  section.append(node("h3", "Day by day", "subheading"), link("Full itinerary", "#full-itinerary", "action"));
  if (!trip.days.length) section.append(node("p", "No itinerary days yet."));
  const days = node("ol", "", "trip-outline");
  for (const day of trip.days) {
    const records = trip.activities.filter(a => a.date === day.date && a.state !== "skipped" && a.status !== "Canceled");
    const plans = records.filter(scheduled);
    const anchor = plans.find(a => a.priority) ?? plans.find(fixed) ??
      periods.flatMap(period => plans.filter(a => a.period === period))[0] ?? records[0];
    const row = node("li");
    const jump = link("", "#day-" + day.date, "outline-day");
    const label = formatDate(day.date, routeDate) + " · " + day.city;
    jump.setAttribute("aria-label", "Open day · " + label + " · " + day.title);
    jump.append(node("span", label, "outline-date"), node("strong", day.title), node("span", "Open day →", "outline-open"));
    row.append(jump);
    if (anchor) {
      const status = anchor.state === "booked" ? "Booked" : anchor.reservation ??
        (anchor.state === "planned" && anchor.status === "Optional" ? "Planned" : anchor.status);
      row.append(node("p", status + " · " + anchor.title));
    } else row.append(node("p", "No stops planned."));
    row.append(node("p", "Pace · " + (day.pace || "Not set"), "outline-pace"));
    const night = hotelForNight(trip, day.date);
    if (night?.city && (day.city !== night.city || day.areas?.some(city => city !== night.city))) {
      row.append(node("p", "Overnight · " + night.city, "muted"));
    }
    days.append(row);
  }
  section.append(days);
  return section;
}

function fullItinerary(trip: ViewTrip) {
  const view = panel("full-itinerary");
  view.append(link("Trip overview", "#overview"), node("h1", "Full itinerary", "section-title"));
  if (!trip.days.length) view.append(node("p", "No itinerary days yet."));
  for (const day of trip.days) {
    const section = node("section", "", "full-day");
    const heading = node("h2", "", "subheading");
    heading.append(link(formatDate(day.date, routeDate) + " · " + day.title, "#day-" + day.date));
    section.append(heading);
    const records = trip.activities.filter(a => a.date === day.date && a.status !== "Canceled" && a.state !== "skipped");
    const planned = orderedStops(records, day);
    const optional = periods.flatMap(period => records.filter(a => a.period === period && !scheduled(a)));
    if (!planned.length) section.append(node("p", "No planned stops."));
    for (const group of [planned, optional]) {
      if (!group.length) continue;
      if (group === optional) section.append(node("h3", "Optional alternatives"));
      const list = node("ul");
      for (const stop of group) {
        const status = stop.state === "booked" || stop.status === "Booked" ? "Booked" :
          stop.reservation ?? (stop.status === "Optional" && stop.state === "planned" ? "Planned" : stop.status);
        const item = node("li");
        item.append(node("strong", stop.title), node("span", (stop.time ? formatTime(stop.time) : stop.period) +
          " · " + status, "booking-timing"));
        list.append(item);
      }
      section.append(list);
    }
    view.append(section);
  }
  return view;
}

function hasGuides(trip: Trip) {
  return Boolean(trip.guides?.length || trip.luggage.length || trip.transport.some(leg => leg.status !== "Booked"));
}

function card(title: string, status: string) {
  const item = node("article", "", "card");
  const header = node("div", "", "card-head");
  header.append(node("h4", title));
  if (status) header.append(tag(status));
  item.append(header);
  return item;
}

function copyButton(label: string, value: string) {
  const button = node("button", label, "action");
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(value);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select and copy the text above";
    }
  });
  return button;
}

function bookingCard(record: Booking) {
  const item = card(record.title, record.status);
  item.id = "booking-" + record.id;
  if (record.start && record.end) {
    item.append(node("p", `Check-in ${formatDate(record.start)}${record.checkIn ? " at " + formatTime(record.checkIn) : ""} · Checkout ${formatDate(record.end)}${record.checkOut ? " by " + formatTime(record.checkOut) : ""}`));
  }
  if (record.departure && record.arrival) item.append(node("p", "Depart " + timeLabel(record.departure)), node("p", "Arrive " + timeLabel(record.arrival)));
  if (record.date) item.append(node("p", formatDate(record.date)));
  item.append(node("p", record.payment + " · " + record.flexibility, "muted"), node("p", record.notes));
  if (record.cancelBy) item.append(node("p", "Free cancellation through " + timeLabel(record.cancelBy), "notice"));
  const amounts = [record.total, ...(record.payments ?? []), ...(record.receipt ?? []), ...(record.taxes ?? [])].filter((amount) => amount !== undefined);
  const practical: HTMLElement[] = amounts.map((amount) => node("p", amount.label + " · " + formatMoney(amount)));
  if (record.confirmation) practical.push(node("p", "Confirmation · " + record.confirmation, "reservation-code"));
  if (record.details) practical.push(node("p", record.details));
  if (record.address) practical.push(node("p", record.address), addressTools(record.address));
  if (record.source) practical.push(node("p", "Source · " + record.source, "muted"));
  if (record.confirmation) practical.push(copyButton("Copy confirmation", record.confirmation));
  if (practical.length) item.append(details("Reservation and payment details", ...practical));
  if (record.url) item.append(link("Official site or booking management", record.url));
  if (record.start) item.append(directions(record.address ?? record.title));
  return item;
}

function bookings(trip: Trip) {
  const section = panel("bookings", "Bookings");
  const active = trip.bookings.filter((record) => record.status === "Booked");
  const history = trip.bookings.filter((record) => record.status !== "Booked");
  for (const record of active) section.append(bookingCard(record));
  const totals = new Map<string, number>();
  for (const { total } of active) {
    if (!total) continue;
    const subtotal = totals.get(total.currency) ?? 0;
    totals.set(total.currency, subtotal + Math.round(total.amount * 100));
  }
  section.append(details("Known booking totals by currency",
    node("p", "Based on listed booking amounts. Payment, receipt and included tax lines describe those same bookings. Race entry amount, unpriced items and separately payable taxes are outside these totals."),
    ...[...totals].map(([currency, cents]) => node("p", formatMoney({ currency, amount: cents / 100 })))));
  const travelerBookings = trip.activities.filter((item) => item.state === "booked");
  if (travelerBookings.length) {
    section.append(node("h3", "Marked booked by a traveler"));
    for (const item of travelerBookings) {
      section.append(link(item.title + " · " + formatDate(item.date), "#day-" + item.date, "list-link"));
    }
  }
  if (history.length) section.append(details("Cancellation and payment history", ...history.map(bookingCard)));
  return section;
}

function tasks(trip: ViewTrip, change?: SavePlan) {
  const section = panel("tasks", "Checklist");
  const list = node("ul", "", "checklist task-list");
  const done = node("ul", "", "checklist task-list");
  const canceled = node("ul", "", "checklist task-list");
  const remaining = openTasks(trip).length;
  section.append(node("p", remaining ? `${remaining} left to do` : "You’re caught up.", "muted"));
  for (const task of trip.tasks) {
    const item = node("li");
    const title = node("h3", task.title);
    if (change && trip.checklist && task.status !== "Canceled") {
      const check = node("input");
      check.type = "checkbox";
      check.checked = task.status === "Done";
      const label = node("label", "", "task-toggle");
      label.append(check, node("span", task.title));
      title.replaceChildren(label);
      check.addEventListener("change", async () => {
        check.disabled = true;
        try {
          await change({ action: "set-task", task: task.id, done: check.checked });
          document.querySelector<HTMLElement>("#tasks summary, #tasks input")?.focus({ preventScroll: true });
          announcePlan(check.checked ? "Marked complete." : "Reopened.");
        } catch (error) {
          check.checked = !check.checked;
          check.disabled = false;
          const notice = node("p", errorMessage(error), "notice");
          notice.setAttribute("role", "status");
          item.append(notice);
        }
      });
    }
    item.append(title);
    if (task.notes || task.deadline || task.url || task.window || task.dependsOn?.length) {
      const info = details("Details");
      if (task.window) info.append(node("p", task.window, "eyebrow"));
      if (task.notes) info.append(node("p", task.notes));
      const dependencies = task.dependsOn?.map((id) => trip.tasks.find((entry) => entry.id === id)?.title).filter(Boolean);
      if (dependencies?.length) info.append(node("p", "After " + dependencies.join(" · "), "muted"));
      if (task.deadline) info.append(node("p", "Deadline · " + timeLabel(task.deadline), "notice"));
      if (task.url) info.append(link("Official information", task.url));
      item.append(info);
    }
    (task.status === "Done" ? done : task.status === "Canceled" ? canceled : list).append(item);
  }
  if (remaining) section.append(list);
  if (done.childElementCount) section.append(details("Completed (" + done.childElementCount + ")", done));
  if (canceled.childElementCount) section.append(details("Canceled (" + canceled.childElementCount + ")", canceled));
  return section;
}

function references(trip: Trip) {
  const section = panel("references", "References");
  const list = node("ul", "", "checklist");
  for (const ref of trip.references) {
    const item = node("li");
    item.append(link(ref.title, ref.url), node("p", ref.notes));
    if (ref.estimate) item.append(node("p", ref.estimate.label + " · " + formatMoney(ref.estimate), "muted"));
    if (ref.verifiedOn) item.append(node("p", "Verified " + formatDate(ref.verifiedOn), "muted"));
    if (ref.day) item.append(link("Related day", "#day-" + ref.day));
    if (ref.place) {
      const place = trip.places.find(({ id }) => id === ref.place);
      if (place) item.append(node("p", "Related place · " + place.title));
    }
    for (const stamp of ref.timestamps ?? []) item.append(node("p", stamp.time + " · " + stamp.notes));
    list.append(item);
  }
  section.append(list);
  return section;
}

function cityView(trip: Trip, name: string) {
  const section = panel("city", name);
  const days = trip.days.filter((day) => dayCity(day) === name || day.areas?.includes(name));
  if (!days.length) {
    section.append(node("p", "There are no itinerary days for this city."));
    return section;
  }
  const stays = trip.bookings.filter(({ kind, status, city, start, end }) => kind === "Hotel" && status === "Booked" &&
    start && end && days.some((day) => start <= day.date && day.date < end &&
      (day.areas?.length ? city === name : dayCity(day) === name)));
  if (stays.length) {
    section.append(node("h3", "Stays", "subheading"));
    for (const stay of stays) section.append(link(stay.title, "#booking-" + stay.id, "list-link"));
  }
  section.append(node("h3", "Days and neighborhoods", "subheading"));
  const neighborhoods = [...new Set(days.flatMap((day) => day.neighborhoods ?? []))];
  if (neighborhoods.length) section.append(node("p", neighborhoods.join(" · "), "muted"));
  for (const day of days) {
    section.append(link(formatDate(day.date, routeDate) + " · " + day.title, "#day-" + day.date, "list-link"));
  }
  section.append(link("Explore saved places in " + name + " →", "#places-city-" + encodeURIComponent(name), "action"));
  return section;
}

function decodeRoute(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function mergePlan(trip: Trip, plan: SharedPlan): ViewTrip {
  const moves = new Map(plan.moves.map((move) => [move.activity, move]));
  const preferences = new Map(plan.activityPreferences?.map((preference) => [preference.activity, preference]));
  const states = new Map(plan.activityStates?.map(({ activity, state }) => [activity, state]));
  const activities = trip.activities.map((record) => {
    const changed = moves.get(record.id);
    if (fixed(record) || record.status === "Canceled") return record;
    const moved = { ...record, state: states.get(record.id) };
    if (changed && (changed.day !== record.date || changed.period !== record.period)) {
      Object.assign(moved, { date: changed.day, period: changed.period, time: undefined, moved: true });
    }
    const preference = preferences.get(record.id);
    if (!preference) return moved;
    return { ...moved, priority: preference.priority, madeOptional: preference.optional,
      status: preference.optional ? "Optional" as const : moved.status };
  });
  const places = [...trip.places, ...(plan.ideas ?? []).map(({ id, title, city, notes, url, address }) => ({
    id, title, city: city || undefined, notes, url, address, category: "", neighborhood: "",
  }))];
  for (const addition of plan.additions) {
    const place = places.find(({ id }) => id === addition.place);
    if (!place || activities.some((record) => record.place === place.id && !["Optional", "Canceled"].includes(record.status))) continue;
    const activity = "saved:" + place.id;
    activities.push({ id: activity, date: addition.day, period: addition.period,
      title: place.title, place: place.id, status: preferences.get(activity)?.optional ? "Optional" : "Planned",
      madeOptional: preferences.get(activity)?.optional, flexibility: "Flexible",
      priority: preferences.get(activity)?.priority, state: states.get(activity) });
  }
  for (const row of plan.reservations ?? []) {
    const activity = activities.find(a => a.id === row.activity);
    if (activity && !fixed(activity)) activity.reservation = row.reservation;
  }
  const checks = new Map(plan.checklist?.map(({ task, done }) => [task, done]));
  const tasks = trip.tasks.map((task) => {
    const done = checks.get(task.id);
    return done === undefined || task.status === "Canceled" ? task : { ...task, status: done ? "Done" : "Open" };
  });
  const days = trip.days.map((day) => {
    if (!day.training) return day;
    const entries = (plan.training ?? []).filter((window) => window.day === day.date);
    return { ...day, training: { ...day.training, ...Object.fromEntries(entries.map(({ traveler, notes }) => [traveler, notes])) } };
  });
  return { ...trip, activities, places, tasks, days, visited: plan.visited, ideas: plan.ideas, checklist: plan.checklist,
    activityPreferences: plan.activityPreferences, activityStates: plan.activityStates, training: plan.training };
}

function editDialog(trip: ViewTrip, item: EditDraft, save: SavePlan) {
  const dialog = $("edit-dialog");
  if (!(dialog instanceof HTMLDialogElement)) throw new Error("Missing itinerary dialog.");
  const form = dialog.querySelector("form");
  const date = form?.querySelector<HTMLSelectElement>('[name="date"]');
  const period = form?.querySelector<HTMLSelectElement>('[name="period"]');
  const status = $("edit-status");
  const submit = form?.querySelector<HTMLButtonElement>("[type=submit]");
  const cancel = form?.querySelector<HTMLButtonElement>("#cancel-edit");
  const unschedule = form?.querySelector<HTMLButtonElement>("#unschedule-idea");
  const optional = form?.querySelector<HTMLButtonElement>("#optional-activity");
  const priority = form?.querySelector<HTMLButtonElement>("#priority-activity");
  const include = form?.querySelector<HTMLButtonElement>("#include-activity");
  const skip = form?.querySelector<HTMLButtonElement>("#skip-activity");
  const book = form?.querySelector<HTMLButtonElement>("#book-activity");
  if (!form || !date || !period || !submit || !cancel || !unschedule || !optional || !priority || !include || !skip || !book) throw new Error("Missing itinerary controls.");
  $("edit-title").textContent = item.action === "add" ? "Add " + item.title : item.title;
  const savedPlace = item.action === "move" && item.activity.startsWith("saved:") ? item.activity.slice(6) : undefined;
  const idea = item.action === "add" ? trip.ideas?.find(({ id }) => id === item.place) : undefined;
  const option = (day: Day) => new Option(formatDate(day.date, longDate) + " · " + day.city, day.date);
  date.replaceChildren(new Option("Choose a day", ""));
  const area = idea?.city ?? (item.action === "add" ? trip.places.find(({ id }) => id === item.place)?.city : undefined);
  const sameCity = (day: Day) => [dayCity(day), ...(day.areas ?? [])].some((city) => city.toLowerCase() === area?.toLowerCase());
  const matching = trip.days.filter(sameCity);
  if (area && matching.length && matching.length < trip.days.length) {
    const group = node("optgroup");
    group.label = "Days in " + area;
    group.append(...matching.map(option));
    const other = node("optgroup");
    other.label = "Other days";
    other.append(...trip.days.filter((day) => !sameCity(day)).map(option));
    date.append(group, other);
  } else {
    date.append(...trip.days.map(option));
  }
  unschedule.hidden = !savedPlace || !trip.ideas;
  const activity = item.action === "move" ? trip.activities.find(({ id }) => id === item.activity) : undefined;
  const canPrefer = Boolean(trip.activityPreferences && activity && !fixed(activity) &&
    (activity.status !== "Optional" || activity.madeOptional));
  optional.hidden = !canPrefer || Boolean(activity?.time || activity?.state === "booked");
  priority.hidden = !canPrefer || Boolean(activity?.madeOptional);
  optional.textContent = activity?.madeOptional ? "Put back on the plan" : "Make optional";
  priority.textContent = activity?.priority ? "Remove priority" : "Mark as priority";
  const canSetStatus = Boolean(trip.activityStates && activity && !fixed(activity));
  include.hidden = !canSetStatus || (activity?.status !== "Optional" && activity?.state !== "planned") ||
    activity?.state === "skipped" || activity?.state === "booked" || Boolean(activity?.madeOptional);
  include.textContent = activity?.state === "planned" ? "Return to optional ideas" : "Put on the plan";
  skip.hidden = !canSetStatus || activity?.state === "booked";
  book.hidden = !canSetStatus || activity?.state === "skipped";
  skip.textContent = activity?.state === "skipped" ? "Restore to plan" : "Skip this stop";
  book.textContent = activity?.state === "booked" ? "Clear booked status" : "Mark as booked";
  $("plan-actions").hidden = [unschedule, optional, priority, include, skip, book].every((button) => button.hidden);
  const setBusy = (busy: boolean) => {
    for (const input of [date, period, submit, cancel, unschedule, optional, priority, include, skip, book]) input.disabled = busy;
  };
  dialog.oncancel = (event) => { if (submit.disabled) event.preventDefault(); };
  const changePreference = async (update: PlanUpdate, message: string) => {
    setBusy(true);
    status.textContent = "Saving…";
    try {
      await save(update, false);
      dialog.close();
      window.dispatchEvent(new Event("travel:update"));
      announcePlan(message);
      if (update.action === "activity-preference" && update.preference === "optional" && update.enabled) {
        const choices = document.getElementById("day-optional-ideas");
        if (choices instanceof HTMLDetailsElement) {
          choices.open = true;
          choices.querySelector("summary")?.focus();
        }
      }
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      setBusy(false);
    }
  };
  $("reservation-heading").hidden = book.hidden;
  for (const [id, value] of [["needs-reservation", "Needs booking"], ["walk-in", "Walk-in"]] as const) {
    const button = $(id) as HTMLButtonElement;
    button.hidden = book.hidden || activity?.state === "booked";
    button.setAttribute("aria-pressed", String((activity?.reservation ?? activity?.status) === value));
    button.onclick = () => {
      if (activity && !submit.disabled) void changePreference({ action: "reservation", activity: activity.id, reservation: value }, value);
    };
  }
  include.onclick = () => {
    if (activity) void changePreference({ action: "activity-state", activity: activity.id,
      state: activity.state === "planned" ? null : "planned" },
      activity.state === "planned" ? "Moved to optional ideas." : "Added to the plan.");
  };
  skip.onclick = () => {
    if (activity) void changePreference({ action: "activity-state", activity: activity.id,
      state: activity.state === "skipped" ? null : "skipped" },
      activity.state === "skipped" ? "Restored." : "Moved to Skipped for this day.");
  };
  book.onclick = () => {
    if (activity) void changePreference({ action: "activity-state", activity: activity.id,
      state: activity.state === "booked" ? null : "booked" },
      activity.state === "booked" ? "Booked status cleared." : "Marked as booked.");
  };
  unschedule.onclick = () => {
    if (savedPlace) void changePreference({ action: "unschedule", place: savedPlace }, "Removed from this day. Still in Saved places.");
  };
  optional.onclick = () => {
    if (activity) void changePreference({ action: "activity-preference", preference: "optional", activity: activity.id,
      enabled: !activity.madeOptional }, activity.madeOptional ? "Put back on the plan." : "Moved to optional ideas for this day.");
  };
  priority.onclick = () => {
    if (activity) void changePreference({ action: "activity-preference", preference: "priority", activity: activity.id,
      enabled: !activity.priority }, activity.priority ? "Priority removed." : "Marked as priority.");
  };
  date.value = item.date;
  period.replaceChildren(...periods.map((entry) => new Option(entry, entry)));
  period.value = item.period;
  status.textContent = "";
  const saveLabel = item.action === "add" ? "Add to itinerary" : "Save day and time";
  submit.textContent = saveLabel;
  let acknowledged: string | null = null;
  form.oninput = () => { acknowledged = null; status.textContent = ""; submit.textContent = saveLabel; };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const target = trip.days.find((day) => day.date === date.value);
    const selectedPeriod = periods.find((entry) => entry === period.value);
    if (!target || !selectedPeriod) return;
    const existing = item.action === "move" ? trip.activities.find(({ id }) => id === item.activity) : undefined;
    const candidate = existing ?? { title: item.title, status: "Planned" as const };
    const time = existing && existing.date === target.date && existing.period === selectedPeriod ? existing.time : undefined;
    const warnings = scheduleWarnings(trip, target, { ...candidate, time, period: selectedPeriod });
    if (warnings.length && acknowledged !== target.date + period.value) {
      status.textContent = warnings.join(" ");
      submit.textContent = "Save anyway";
      acknowledged = target.date + period.value;
      return;
    }
    setBusy(true);
    status.textContent = "Saving…";
    try {
      const slot = { day: target.date, period: selectedPeriod };
      const update: PlanUpdate = item.action === "move"
        ? { action: "move", activity: item.activity, ...slot }
        : { action: "add", place: item.place, ...slot };
      await save(update, false);
      dialog.close();
      const hash = "#day-" + target.date;
      if (location.hash !== hash) history.pushState(null, "", hash);
      window.dispatchEvent(new Event("travel:update"));
      document.getElementById("stop-" + (item.action === "move" ? item.activity : "saved:" + item.place))?.focus();
      announcePlan((item.action === "move" ? "Updated for " : "Added to ") + formatDate(target.date, routeDate) + ".");
    } catch (error) {
      status.textContent = errorMessage(error);
    } finally {
      setBusy(false);
    }
  };
  dialog.showModal();
}

async function config(api: Api): Promise<AppConfig> {
  try {
    return await api.request<AppConfig>("config");
  } catch {
    return {};
  }
}

async function start() {
  const params = new URLSearchParams(location.search);
  const hasCopy = hasOfflineCopy();
  $("open-offline").hidden = !hasCopy;
  $("open-offline").setAttribute("href", "?offline=1" + location.hash);
  const offlineMode = params.has("offline") || (!navigator.onLine && hasCopy);
  const offline = offlineMode ? await showOfflineTrip() : undefined;
  if (offlineMode && !offline) return;
  const connected = offline ? undefined : await connectApi();
  $("open-offline").hidden = true;
  const api = connected?.api;
  const catalog = connected?.catalog;
  const requested = params.get("trip");
  const id = catalog?.trips.find((trip) => trip.id === requested)?.id ?? catalog?.default ?? offline?.trip.id;
  if (!id) throw new Error("Missing trip ID.");
  const [seed, { maps, pushPublicKey, pushEnrollment, pushTest, chat = false }]: [Trip, AppConfig] = api ?
    await Promise.all([api.request<Trip>("trip/" + encodeURIComponent(id)), config(api)]) : [offline!.trip, {}];
  let trip: ViewTrip = offline?.trip ?? { ...seed, visited: [] };
  let canEdit = false;
  const exploreState: ExploreState = {};
  const feedback = api && connected?.hosted ? feedbackTools(api,id) : undefined;
  const notices = new Map<string,string>();
  const preferences = connected?.updates?.(id);
  const dismissed = new Set<string>(preferences?.dismissed ?? []);
  let muted = preferences?.muted ?? false;
  const rememberUpdates = () => connected?.updates?.(id, { dismissed: [...dismissed].slice(-150), muted });
  const planPath = "plan/" + encodeURIComponent(id);
  let lastChange = 0;
  let lastPlan = "";
  if (api) try {
    const plan = await api.request<SharedPlan>(planPath);
    trip = mergePlan(seed, plan);
    lastPlan = JSON.stringify(plan);
    canEdit = true;
  } catch {
    // The base itinerary is still usable if shared edits are temporarily unavailable.
  }
  function todayOnTrip() {
    const tzDate = tripToday(trip.timezone);
    return trip.days.find((day) => day.date === tzDate && !day.timezone) ??
      trip.days.find((day) => day.timezone && day.date === tripToday(day.timezone));
  }
  let today = todayOnTrip();
  const trips = $("trips");
  if (!(trips instanceof HTMLSelectElement)) throw new Error("Missing trip selector.");
  trips.replaceChildren(...(catalog?.trips ?? []).map((entry) => new Option(entry.name, entry.id)));
  trips.value = id;
  if (catalog && catalog.trips.length > 1) trips.closest("label")?.removeAttribute("hidden");
  trips.addEventListener("change", () => { location.href = "?trip=" + encodeURIComponent(trips.value); });
  document.title = trip.name + " · Travel Journal";
  $("trip-name").textContent = trip.name;
  document.body.dataset.theme = trip.theme ?? "";

  const links = sections.map(([section, label, glyph]) => {
    const anchor = link("", "#" + section);
    anchor.dataset.section = section;
    anchor.append(icon(glyph), node("span", label));
    return anchor;
  });
  $("sections").replaceChildren(...links);

  let pendingWrite = Promise.resolve();
  let writeVersion = 0;
  let pendingWrites = 0;
  function change(payload: PlanUpdate, render = true) {
    if (!api || !navigator.onLine) return Promise.reject(new Error("Connect to the internet to save changes."));
    writeVersion += 1;
    pendingWrites += 1;
    const write = pendingWrite.then(async () => {
      const result = await api.request<SharedPlan>(planPath, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Travel-Edit": "1" },
        body: JSON.stringify(payload),
      });
      trip = mergePlan(seed, result);
      lastPlan = JSON.stringify(result);
      lastChange = Date.now();
      if (render) navigate(false, true);
    }).finally(() => { pendingWrites -= 1; });
    pendingWrite = write.catch(() => {});
    return write;
  }

  const ask = (messages: ChatTurn[]) => api!.request<ChatReply>("chat/" + encodeURIComponent(id), {
    method: "POST", headers: { "Content-Type": "application/json", "X-Travel-Edit": "1" },
    body: JSON.stringify({ messages }),
  });
  const chatDialog = $("trip-chat-dialog") as HTMLDialogElement;
  function openChat() {
    if (!api || !navigator.onLine) return;
    const container = $("trip-chat-content");
    if (!container.firstElementChild) container.append(tripChat(chat, ask, (payload) => change(payload)));
    if (!chatDialog.open) chatDialog.showModal();
  }
  const chatButton = $("open-chat");
  chatButton.hidden = !api;
  chatButton.addEventListener("click", openChat);

  const editIdea: EditIdea = (draft = {}, context = {}) => {
    ideaDialog(trip, draft, context, change, ({ id: place, created, scheduled: addedToDay }) => {
      if (context.day) {
        navigate(false, true);
        const stop = addedToDay && place ? document.getElementById("stop-saved:" + place) : null;
        const focus = stop ?? document.getElementById("add-stop");
        const disclosure = !stop && focus?.closest("details");
        if (disclosure) disclosure.open = true;
        focus?.focus({ preventScroll: !stop });
        announcePlan(addedToDay ? "Stop added to this day." : "Idea saved for later.");
        return;
      }
      if (created && place) {
        Object.assign(exploreState, { search: "", city: "", neighborhood: "", category: "", status: "Unscheduled",
          nearby: false, recommended: false, mode: "list", filtersOpen: false, recentPlace: place });
        history.replaceState(null, "", "#places-ideas");
      }
      navigate(created === true, true);
      const card = place ? document.getElementById("idea-" + place) : null;
      if (card) {
        card.focus({ preventScroll: true });
      } else {
        document.getElementById("add-idea")?.focus({ preventScroll: true });
      }
      announcePlan(!place ? "Idea deleted." : created ? "Idea saved for later." : "Idea updated.");
    });
  };

  function edit(item: EditDraft) {
    editDialog(trip, item, change);
  }
  $("cancel-edit").addEventListener("click", () => {
    const dialog = $("edit-dialog");
    if (dialog instanceof HTMLDialogElement) dialog.close();
  });

  let current: string | undefined;
  let pageHash = "";
  let selectedDay = today?.date;
  let dayNavigation: ReturnType<typeof itinerary> | undefined;
  const openTripSections = new Set<string>();
  chatDialog.addEventListener("close", () => {
    if (location.hash === "#chat") history.replaceState(null, "", "#" + (pageHash || "days"));
  });

  function tripWorkspace(hash: string) {
    if (hash === "full-itinerary") return fullItinerary(trip);
    const view = panel("trip");
    const pending = trip.activities.filter(a => (a.reservation ?? a.status) === "Needs booking" &&
      a.state !== "skipped" && a.state !== "booked").sort((a,b) => a.date.localeCompare(b.date));
    const windows = bookingWindows(trip);
    if (hash === "trip" || hash === "overview") view.append(overview(trip, windows));
    const queue = panel("booking-queue", "When to book");
    for (const entry of windows) {
      const a = entry.activity;
      const place = trip.places.find(p => p.id === a.place);
      const row = node("article", "", "card");
      row.id = windowId(a.id);
      row.tabIndex = -1;
      row.setAttribute("aria-label", a.title);
      row.append(node("h3", a.title), node("p", entry.optional ? "Optional" : "Needs booking", "muted"),
        node("p", entry.timing));
      if (a.bookingOpens && a.whenToBook) row.append(node("p", a.whenToBook));
      if (entry.deadline) row.append(node("p", "Checklist deadline · " + entry.deadline.label));
      const visit = a.bookingForDate ?? a.date;
      row.append(link((entry.optional ? "Possible visit · " : "Visit · ") + formatDate(visit), "#day-" + visit));
      const url = place?.bookingUrl ?? a.url ?? place?.url;
      if (url) row.append(link("Booking information", url, "action"));
      queue.append(row);
    }
    if (!windows.length && (hash.startsWith("window-") || hash === "booking-queue")) {
      queue.append(node("p", "No booking windows to show."));
    }
    queue.tabIndex = -1;
    if (windows.length || hash.startsWith("window-") || hash === "booking-queue") view.append(queue);
    const updates = node("div");

    const reminders = trip.tasks.filter(t => t.status === "Open" && t.deadline &&
      t.deadline.date >= tripToday(t.deadline.zone) && t.deadline.date <= new Date(Date.parse(tripToday(t.deadline.zone)) + 7*86400000).toISOString().slice(0,10));
    const messages = new Map(notices);
    for (const item of pending) {
      const opens = item.bookingOpens;
      if (!opens) continue;
      const today = tripToday(opens.zone);
      const week = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0,10);
      if (opens.date >= today && opens.date <= week)
        messages.set("booking:" + item.id + opens.date, item.title + " · Booking opens " + timeLabel(opens));
    }
    for (const t of reminders) messages.set(t.id + t.deadline!.date, t.title + " · " + timeLabel(t.deadline!));
    for (const [key, message] of messages) {
      if (muted || dismissed.has(key)) continue;
      const row = node("p", message + " ");
      const dismiss = node("button", "Dismiss");
      dismiss.onclick = () => { dismissed.add(key); rememberUpdates(); row.remove(); };
      row.append(dismiss);
      updates.append(row);
    }
    if (!updates.childElementCount) updates.append(node("p", muted ? "Updates muted for this visit." : "You’re up to date."));
    const mute = node("button", muted ? "Unmute updates" : "Mute for this visit");
    mute.onclick = () => { muted = !muted; rememberUpdates(); navigate(false,true); };
    const updatePanel = details("Updates", updates, mute);
    if (connected?.hosted && api && pushPublicKey && navigator.onLine)
      updatePanel.append(deviceUpdates(api, trip.id, pushPublicKey, Boolean(pushEnrollment), Boolean(pushTest)));
    else if (offline || !navigator.onLine)
      updatePanel.append(node("p", "Connect and sign in to manage device notifications.", "muted"));
    else if (connected?.hosted)
      updatePanel.append(node("p", "Device notifications and test sends are currently off.", "muted"));
    updatePanel.id = "updates";
    updatePanel.open = hash === "updates";
    view.append(updatePanel);
    if (feedback && navigator.onLine) view.append(feedback.more());
    const groups = [
      ["bookings", "Bookings", () => bookings(trip)],
      ["tasks", "Planning checklist", () => tasks(trip, canEdit && navigator.onLine ? change : undefined)],
      ...(offline || connected?.hosted ? [["offline", "Offline access · " + offlineStatus(lastChange), () => offlineSettings(() => trip, offline?.savedAt)] as const] : []),
      ["references", "References and research", () => references(trip)],
      ...(hasGuides(trip) ? [["logistics", "Transport & travel guides", () => travelGuides(trip)] as const] : []),
    ] as const;
    for (const [id, title, render] of groups) {
      const content = render();
      content.querySelector(":scope > h2")?.remove();
      const group = details(title, content);
      if (id === "offline") content.addEventListener("offline-copy-change", () => {
        group.querySelector("summary")!.textContent = "Offline access · " + offlineStatus(lastChange);
      });
      group.classList.add("trip-group");
      const requested = hash === id || (id === "bookings" && hash !== "booking-queue" && hash.startsWith("booking-"));
      group.open = requested || openTripSections.has(id);
      group.addEventListener("toggle", () => {
        if (group.open) openTripSections.add(id);
        else openTripSections.delete(id);
      });
      view.append(group);
    }
    if (hash.startsWith("city-")) view.append(cityView(trip, decodeRoute(hash.slice(5))));
    if (trip.highlights?.length) view.append(details("Trip highlights", ...trip.highlights.map(h =>
      link(formatDate(h.date, routeDate) + " · " + h.title, "#day-" + h.date, "list-link"))));
    const print = node("button", "Print itinerary");
    print.onclick = () => window.print();
    view.append(details("Print", print));
    return view;
  }

  function navigate(scroll: boolean, refresh = false) {
    const requested = location.hash.slice(1);
    if (requested === "chat" && current && !refresh) {
      openChat();
      return;
    }
    const defaultView = !today && tripToday(trip.timezone) < (trip.days[0]?.date ?? trip.start) ? "trip" : "days";
    const hash = requested === "chat" ? pageHash : requested || defaultView;
    const previousHash = pageHash;
    pageHash = hash;
    const active = hash === "places" || hash.startsWith("places-") || (hash.startsWith("idea-") || hash.startsWith("place-")) ? "places" :
      !hash || hash === "days" || hash.startsWith("day-") ? "days" : "trip";
    for (const anchor of links) {
      if (anchor.dataset.section === active) anchor.setAttribute("aria-current", "page");
      else anchor.removeAttribute("aria-current");
    }
    const content = $("content");
    const editing = canEdit && navigator.onLine;
    if (active === "days") {
      if (hash.startsWith("day-")) {
        const date = hash.slice(4);
        if (trip.days.some((entry) => entry.date === date)) selectedDay = date;
      }
      if (!dayNavigation || current !== active || refresh) {
        dayNavigation = itinerary(trip, today, { maps, suggest: editing ? feedback?.compose : undefined, change: editing && trip.training ? change : undefined, edit: editing ? edit : undefined, editIdea: trip.ideas && editing ? editIdea : undefined });
        content.replaceChildren(dayNavigation.section);
      }
      if (selectedDay) dayNavigation.show(selectedDay);
      links[0].href = selectedDay ? "#day-" + selectedDay : "#days";
    } else if (active === "places") {
      const ideaEditor = trip.ideas && editing ? editIdea : undefined;
      const restaurantRoute = hash === "places-restaurants" || hash.startsWith("places-restaurants-");
      const discoveryRoute = hash === "places-discover" || hash.startsWith("places-discover-");
      const date = /^places-(?:restaurants|discover|near|options|recommended)-(\d{4}-\d{2}-\d{2})$/.exec(hash)?.[1];
      const fromDay = trip.days.find((entry) => entry.date === date);
      const back = fromDay && link("Back to " + formatDate(fromDay.date, routeDate), "#day-" + fromDay.date, "action day-return");
      const tabs = node("nav", "", "explore-nav");
      tabs.setAttribute("aria-label", "Explore");
      const savedTab = link("Places", "#places");
      const restaurantTab = link("Food", "#places-restaurants");
      (restaurantRoute || discoveryRoute ? restaurantTab : savedTab).setAttribute("aria-current", "page");
      if (restaurantRoute || discoveryRoute) tabs.append(savedTab);
      else tabs.append(link("Find food", "#places-restaurants", "action"));
      content.replaceChildren(tabs);
      if (back) content.append(back);
      if (discoveryRoute || (restaurantRoute && !trip.guides?.length)) {
        if (discoveryRoute) content.append(link("Trip food & matcha", "#places-restaurants" + (date ? "-" + date : ""), "action"));
        content.append(restaurants(fromDay ?? today, ideaEditor));
      } else {
        const nearbyDay = hash.startsWith("places-near-") || restaurantRoute ? fromDay : undefined;
        if (scroll || current !== active) {
          const optionDay = hash.startsWith("places-options-") ? fromDay : undefined;
          const recommendedDay = hash.startsWith("places-recommended") ? fromDay : undefined;
          const recommendedCity = recommendedDay && [dayCity(recommendedDay), ...(recommendedDay.areas ?? [])].find((city) =>
            trip.places.some((place) => place.city === city && trip.recommendations?.includes(place.id)));
          exploreState.city = optionDay ? dayCity(optionDay) : recommendedCity ?? (hash.startsWith("places-city-") ? decodeRoute(hash.slice(12)) : "");
          exploreState.recommended = hash.startsWith("places-recommended");
          exploreState.status = hash === "places-ideas" || optionDay ? "Unscheduled" : "";
          Object.assign(exploreState, { search: "", neighborhood: "", category: "", priority: "", cost: "", queueRisk: "", reservationRequirement: "", nearby: Boolean(nearbyDay),
            mode: "list", filtersOpen: false });
        }
        const options: ExploreOptions = { maps, today, fromDay, nearbyDay, foodOnly: restaurantRoute, placeId: hash.startsWith("place-") ? hash.slice(6) : undefined, edit: editing ? edit : undefined,
          change: editing ? change : undefined, editIdea: ideaEditor };
        content.append(explore(trip, exploreState, options));
      }
    } else {
      content.replaceChildren(tripWorkspace(hash));
    }
    if (scroll) {
      if (hash.startsWith("window-")) {
        const target = document.getElementById(hash) ?? $("booking-queue");
        target.focus({preventScroll: true});
        target.scrollIntoView({block: "start"});
      } else if (previousHash?.startsWith("window-") && (hash === "trip" || hash === "overview")) {
        const preview = [...content.querySelectorAll<HTMLAnchorElement>(".trip-prep a")]
          .find(a => a.hash === "#" + previousHash);
        if (preview) preview.focus();
        else window.scrollTo(0, 0);
      } else if (hash.startsWith("booking-") || ["tasks", "logistics", "updates", "offline"].includes(hash)) document.getElementById(hash)?.scrollIntoView({ block: "start" });
      else if (hash.startsWith("idea-") || hash.startsWith("place-")) document.getElementById(hash)?.focus();
      else {
        window.scrollTo(0, 0);
        if (current === "trip" && hash.startsWith("day-")) {
          content.querySelector<HTMLSelectElement>(".day-controls select")?.focus({preventScroll: true});
        }
      }
    }
    current = active;
    if (requested === "chat") openChat();
    else if (scroll && chatDialog.open) chatDialog.close();
  }

  function printView() {
    const introduction = node("header");
    introduction.append(node("h1", trip.name + " · " + trip.subtitle),
      node("p", formatDate(trip.start) + " – " + formatDate(trip.end)), node("p", trip.travelers.join(" & ")));
    $("print-view").replaceChildren(introduction, ...trip.days.map((day) => dayView(trip, day, { print: true })));
  }
  window.addEventListener("beforeprint", printView);
  window.addEventListener("hashchange", () => navigate(true));
  window.addEventListener("travel:update", () => navigate(false, true));
  document.querySelector(".skip")?.addEventListener("click", (event) => {
    event.preventDefault();
    $("content").focus();
  });
  function connectionStatus() {
    chatButton.hidden = !api || !navigator.onLine;
    const status = $("service-status");
    if (offline) {
      status.replaceChildren("Saved offline copy · Read only. ", link("Open online", "./" + (location.hash || "#days"), "action"));
      return;
    }
    status.textContent = navigator.onLine ?
      canEdit ? "" : "Read-only itinerary · shared updates are unavailable." :
      "Offline. You can still read this itinerary. Changes need a connection.";
  }
  function connectionChanged() {
    connectionStatus();
    navigate(false, true);
    if (navigator.onLine) void refreshPlan();
  }
  window.addEventListener("online", connectionChanged);
  window.addEventListener("offline", connectionChanged);
  connectionStatus();
  let refreshedAt = Date.now();
  let refreshing = false;
  function refreshBlocked() {
    if (document.hidden || !navigator.onLine || pendingWrites || document.querySelector("dialog[open]")) return true;
    const day = document.getElementById("days");
    if (!day) return false;
    // Rebuilding the day would reset an active control, map, disclosure or draft.
    return day.contains(document.activeElement) || Boolean(window.getSelection()?.toString()) ||
      Boolean(day.querySelector('details[open], [data-mode="route"].day-layout, .map-selection:not([hidden]), .map-canvas:not([hidden]), .route-panel input:checked, .route-panel button:disabled')) ||
      [...day.querySelectorAll("textarea")].some(field => field.value !== field.defaultValue);
  }
  async function refreshPlan() {
    if (refreshing || refreshBlocked()) return;
    const currentDay = todayOnTrip();
    if (currentDay?.date !== today?.date) {
      if (!pageHash || pageHash === "days") selectedDay = currentDay?.date;
      today = currentDay;
      navigate(false, true);
    }
    if (!api || !navigator.onLine || Date.now() - refreshedAt < 10_000) return;
    refreshedAt = Date.now();
    const version = writeVersion;
    const route = location.hash;
    refreshing = true;
    try {
      const plan = await api.request<SharedPlan>(planPath);
      if (version !== writeVersion || route !== location.hash || refreshBlocked()) return;
      const snapshot = JSON.stringify(plan);
      if (snapshot === lastPlan) return;
      canEdit = true;
      lastPlan = snapshot;
      lastChange = Date.now();
      const updated = mergePlan(seed, plan);
      for (const item of updated.activities) {
        const old = trip.activities.find(a => a.id === item.id);
        if (old && (old.date !== item.date || old.period !== item.period || old.state !== item.state || old.reservation !== item.reservation))
          notices.set(item.id + item.date + item.period + item.state + item.reservation, item.title + " · Plan updated for " + formatDate(item.date));
      }
      const anchor = [...document.querySelectorAll<HTMLElement>("#days .journey-stop[id]")]
        .find(stop => stop.getBoundingClientRect().bottom > 80 && stop.getBoundingClientRect().top < innerHeight);
      const offset = anchor?.getBoundingClientRect().top;
      const scroll = window.scrollY;
      trip = updated;
      connectionStatus();
      navigate(false, true);
      if (scroll && current === "days") {
        const retained = anchor && document.getElementById(anchor.id);
        window.scrollTo(0, retained && offset !== undefined ? window.scrollY + retained.getBoundingClientRect().top - offset : scroll);
      }
    } catch {
      // Keep the visible itinerary available if the connection drops.
    } finally {
      refreshing = false;
    }
  }
  if (connected?.hosted) window.setInterval(() => {
    if (current === "days" && canEdit) void refreshPlan();
  }, 75_000);
  document.addEventListener("visibilitychange", refreshPlan);
  navigate(Boolean(location.hash));
  $("status").textContent = "";
}

start().catch((error) => {
  console.error(error);
  $("status").textContent = "The itinerary could not load. Check your connection and reload.";
  $("open-offline").hidden = !hasOfflineCopy();
});
