// Run after npm run build.
import assert from "node:assert/strict";
import { bookingMoment, bookingWindows } from "../site/assets/booking-windows.js";

const local = "America/New_York";
const opening = (date, time, zone = "Asia/Tokyo") => ({ date, time, zone });
for (const [date, time, expected] of [
  ["2027-02-16", "00:00", "Feb 15, 2027, 10:00 AM EST"],
  ["2027-02-10", "10:00", "Feb 9, 2027, 8:00 PM EST"],
  ["2027-03-15", "10:00", "Mar 14, 2027, 9:00 PM EDT"],
]) assert.ok(bookingMoment(opening(date, time), local).label.includes(expected));
for (const [date, time] of [["2027-03-14", "02:30"], ["2027-11-07", "01:30"]]) {
  assert.equal(bookingMoment(opening(date, time, local), local).time, undefined);
}

const base = {date: "2030-06-09", status: "Needs booking", bookingOpens: opening("2030-06-01", "10:00")};
const trip = { timezone: "UTC", tasks: [], activities: [
  {...base, id: "optional", status: "Optional"},
  {...base, id: "unpublished", bookingOpens: undefined, whenToBook: "Expected in spring"},
  {...base, status: "Canceled", reservation: "Needs booking"},
  {...base, state: "skipped"}, {...base, state: "booked"}, {...base, status: "Booked"},
]};
const result = bookingWindows(trip, Date.parse("2030-06-02T00:00:00Z"));
assert.deepEqual(result.map(w => w.activity.id), ["optional", "unpublished"]);
assert.ok(result[0].optional && result[0].timing.includes("Check availability"));
assert.ok(result[1].timing.includes("Exact opening unconfirmed") && result[1].timing.includes("Expected in spring"));
