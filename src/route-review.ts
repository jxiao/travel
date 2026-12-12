import { locationCoordinates } from "./locations.js";
import { periods, type Activity, type Coordinates } from "./models.js";
import { details, link, node } from "./ui.js";

interface Stop {
  title: string;
  query: string;
  coordinates: Coordinates;
}

function directKm(a: Coordinates, b: Coordinates) {
  const lat = (a[0] + b[0]) * Math.PI / 360;
  return 111.2 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos(lat));
}

function length(stops: Stop[]) {
  return stops.slice(1).reduce((total, stop, i) => total + directKm(stops[i].coordinates, stop.coordinates), 0);
}

function betterOrder(stops: Stop[], start?: Stop, end?: Stop) {
  if (stops.length < 2 || stops.length > 6 || (!start && !end)) return undefined;
  const route = (order: Stop[]) => [...(start ? [start] : []), ...order, ...(end ? [end] : [])];
  const current = length(route(stops));
  let best = current;
  let chosen = stops;
  function compare(ordered: Stop[], remaining: Stop[]) {
    if (remaining.length === 0) {
      const distance = length(route(ordered));
      if (distance < best) { best = distance; chosen = ordered; }
      return;
    }
    for (const [i, stop] of remaining.entries()) {
      compare([...ordered, stop], [...remaining.slice(0, i), ...remaining.slice(i + 1)]);
    }
  }
  compare([], stops);
  return current - best >= 0.15 ? { ordered: chosen, route: route(chosen), distanceSaved: current - best } : undefined;
}

export function reviewDay(plans: Activity[], queryFor: (plan: Activity) => string | undefined, isFixed: (plan: Activity) => boolean, positionFor?: (plan: Activity) => Coordinates | undefined) {
  const breakdown = periods.map((period) => {
    const count = plans.filter((plan) => plan.period === period).length;
    return period + (count ? ` · ${count} ${count === 1 ? "stop" : "stops"}` : " · open");
  });
  const review = details("Review this day", node("p", breakdown.join(" / "), "muted"));
  const located = plans.map((plan): Stop | undefined => {
    const query = queryFor(plan);
    const coordinates = positionFor?.(plan) ?? (query ? locationCoordinates(query) : undefined);
    return query && coordinates ? { title: plan.title, query, coordinates } : undefined;
  });

  function flexible(index: number) {
    const plan = plans[index];
    return Boolean(plan && located[index] && !plan.time && !plan.priority && !isFixed(plan));
  }

  for (let i = 0; i < plans.length;) {
    if (!flexible(i)) { i += 1; continue; }
    let end = i + 1;
    while (flexible(end) && plans[end].period === plans[i].period) end += 1;
    const suggestion = betterOrder(located.slice(i, end) as Stop[], located[i - 1], located[end]);
    i = end;
    if (!suggestion) continue;
    const { ordered, route, distanceSaved } = suggestion;
    review.append(node("strong", `Possible shorter order · about ${distanceSaved.toFixed(1)} km less between pins`),
      node("p", ordered.map(({ title }) => title).join(" → ")),
      node("p", "Straight-line estimate. Check the actual walking or transit route before changing the plan.", "muted"));
    const params = new URLSearchParams({ api: "1", origin: route[0].query, destination: route[route.length - 1].query });
    if (route.length <= 5) {
      params.set("waypoints", route.slice(1, -1).map(({ query }) => query).join("|"));
      review.append(link("Compare route in Google Maps", "https://www.google.com/maps/dir/?" + params, "action"));
    }
    return review;
  }
  review.append(node("p", "Use the map and directions to check travel between stops.", "muted"));
  return review;
}
