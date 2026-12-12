import type { Activity, Day, Trip } from "./models.js";

export function hotelForNight(trip: Trip, date: string) {
  return trip.bookings.find((booking) => booking.kind === "Hotel" && booking.status === "Booked" &&
    booking.start && booking.end && booking.start <= date && date < booking.end);
}

export function tripToday(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const fields = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [fields.year, fields.month, fields.day].join("-");
}

function minutes(time: string) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}

type Candidate = Pick<Activity, "title" | "period" | "time" | "booking" | "status" | "durationMinutes" | "offsite">;

export function scheduleWarnings(trip: Trip, day: Day, candidate?: Candidate) {
  const warnings = [];
  if (candidate) {
    const window = day.protected?.find(({ period }) => period === candidate.period);
    if (window) warnings.push(window.note);
  }
  const dayPlans = candidate ? [candidate] : trip.activities.filter((item) =>
    item.date === day.date && item.state !== "skipped" && !["Canceled", "Optional"].includes(item.status));
  const zone = day.timezone ?? trip.timezone;
  const land = trip.bookings.find((record) => record.arrival?.date === day.date && record.arrival.zone === zone)?.arrival;
  const depart = trip.bookings.find((record) => record.departure?.date === day.date && record.departure.zone === zone)?.departure;
  const arrivingHotel = trip.bookings.find((record) => record.kind === "Hotel" && record.status === "Booked" && record.start === day.date);
  const hotel = hotelForNight(trip, day.date);
  if (!candidate && trip.lodging && trip.lodging.start <= day.date && day.date < trip.lodging.end && !hotel) {
    warnings.push("No booked hotel covers this night.");
  }
  for (const item of dayPlans) {
    if (item.booking || !item.time) continue;
    const start = minutes(item.time);
    const end = start + (item.durationMinutes ?? 0);
    if (land && start < minutes(land.time)) warnings.push(item.title + " starts before your flight arrives.");
    if (depart && end >= minutes(depart.time)) warnings.push(item.title + " runs into or starts after your flight departure.");
  }
  if (candidate && !candidate.time && !candidate.booking && candidate.status !== "Optional") {
    const startOfPeriod = { Morning: 0, Afternoon: 720, Evening: 1020 }[candidate.period];
    const endOfPeriod = { Morning: 720, Afternoon: 1020, Evening: 1440 }[candidate.period];
    if (depart && endOfPeriod > minutes(depart.time)) {
      warnings.push(candidate.title + " may not fit before the booked flight. Leave time to get to the airport.");
    }
    if (land && startOfPeriod < minutes(land.time)) {
      warnings.push(candidate.title + " may overlap your flight arrival.");
    }
  }
  const dinnerBy = hotel?.dinnerBy?.[day.date];
  if (dinnerBy) {
    const cutoff = minutes(dinnerBy);
    const leg = trip.transport.find(({ id }) => id === day.transport);
    const plannedArrival = leg?.hotelArrival ?? arrivingHotel?.checkIn;
    if (!candidate && plannedArrival && minutes(plannedArrival) > cutoff) warnings.push("Planned hotel arrival is after the included dinner cutoff.");
    for (const item of dayPlans) {
      if (!item.time || !item.offsite) continue;
      if (minutes(item.time) + (item.durationMinutes ?? 0) > cutoff) warnings.push(item.title + " may conflict with the included dinner.");
    }
  }
  return warnings;
}
