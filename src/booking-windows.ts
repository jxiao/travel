import { fixedActivity, type LocalTime, type Trip } from "./models.js";
import { tripToday } from "./schedule.js";
import { formatDate, formatTime } from "./ui.js";

// Resolve a venue's wall time using offsets on either side of a possible clock change.
// An ambiguous or nonexistent wall time must not produce a guessed local equivalent.
function instant(point: LocalTime) {
  const wall = Date.parse(point.date + "T" + point.time + ":00Z");
  if (!Number.isFinite(wall)) return undefined;
  try {
    const formatter = new Intl.DateTimeFormat("en-GB", {timeZone: point.zone, year: "numeric", month: "2-digit",
      day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"});
    const wallAt = (t: number) => {
      const p = Object.fromEntries(formatter.formatToParts(t).map(x => [x.type, x.value]));
      return Date.parse(p.year + "-" + p.month + "-" + p.day + "T" + p.hour + ":" + p.minute + ":00Z");
    };
    const matches = new Set<number>();
    for (const sample of [wall - 86400000, wall + 86400000]) {
      const candidate = wall - (wallAt(sample) - sample);
      if (wallAt(candidate) === wall) matches.add(candidate);
    }
    return matches.size === 1 ? [...matches][0] : undefined;
  } catch { return undefined; }
}

export function bookingMoment(point: LocalTime, localZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const time = instant(point);
  if (time === undefined) return {time, label: formatDate(point.date) + " · " + formatTime(point.time) +
    " (" + point.zone + ", verify time)"};
  const inZone = (zone: string) => new Intl.DateTimeFormat("en-US", {timeZone: zone, month: "short", day: "numeric",
    year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short"}).format(time);
  const venue = inZone(point.zone);
  const local = inZone(localZone);
  return {time, label: venue + (local === venue ? "" : " · Your time: " + local)};
}

export function bookingWindows(trip: Trip, now = Date.now()) {
  const entries = [];
  for (const activity of trip.activities) {
    if (fixedActivity(activity) || activity.status === "Canceled" || activity.state === "booked" ||
        activity.state === "skipped" || activity.reservation === "Walk-in") continue;
    const optional = activity.status === "Optional" && activity.state !== "planned";
    const required = (activity.reservation ?? activity.status) === "Needs booking";
    if (!required && !(optional && (activity.bookingOpens || activity.whenToBook))) continue;
    const opening = activity.bookingOpens && bookingMoment(activity.bookingOpens);
    const deadlines = trip.tasks.filter(t => t.status === "Open" && t.bookingActivity === activity.id && t.deadline)
      .map(t => bookingMoment(t.deadline!)).sort((a,b) => (a.time ?? Infinity) - (b.time ?? Infinity));
    const timing = opening ? (opening.time !== undefined && opening.time <= now ?
      "Scheduled opening passed · Check availability · " : "Booking opens · ") + opening.label :
      "Exact opening unconfirmed" + (activity.whenToBook ? " · " + activity.whenToBook : "");
    const firstAction = Math.min(opening?.time ?? Infinity, deadlines[0]?.time ?? Infinity);
    const visitDate = activity.bookingForDate ?? activity.date;
    const pastVisit = visitDate < tripToday(trip.timezone, new Date(now));
    const nextAction = deadlines[0]?.time !== undefined && deadlines[0].time < (opening?.time ?? Infinity)
      ? "Checklist deadline · " + deadlines[0].label : timing;
    entries.push({activity, optional, timing, deadline: deadlines[0], firstAction, nextAction, pastVisit});
  }
  return entries.sort((a,b) => Number(a.pastVisit) - Number(b.pastVisit) || a.firstAction - b.firstAction || a.activity.date.localeCompare(b.activity.date));
}

export type BookingWindow = ReturnType<typeof bookingWindows>[number];
