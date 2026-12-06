import { periods, type Catalog, type Period, type SharedPlan, type Trip } from "../src/models.js";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function loadCatalog(db: D1Database): Promise<Catalog> {
  const row = await db.prepare("SELECT document FROM trip_catalog WHERE id = 1").first<string>("document");
  if (!row) throw new ApiError(503, "Private trip data is unavailable.");
  return JSON.parse(row) as Catalog;
}

export async function loadTrip(db: D1Database, id: string): Promise<Trip> {
  const row = await db.prepare("SELECT document FROM trip_seeds WHERE id = ?").bind(id).first<string>("document");
  if (!row) throw new ApiError(404, "Trip not found.");
  return JSON.parse(row) as Trip;
}

export async function snapshot(db: D1Database, id: string): Promise<SharedPlan> {
  type PlanRow = SharedPlan["moves"][number] | SharedPlan["additions"][number] | { place: string };
  const [moves, additions, visited] = await db.batch<PlanRow>([
    db.prepare("SELECT activity, day, period FROM moves WHERE trip = ? ORDER BY activity").bind(id),
    db.prepare("SELECT place, day, period FROM additions WHERE trip = ? ORDER BY place").bind(id),
    db.prepare("SELECT place FROM visited WHERE trip = ? ORDER BY place").bind(id),
  ]);
  return {
    moves: moves.results as SharedPlan["moves"],
    additions: additions.results as SharedPlan["additions"],
    visited: (visited.results as { place: string }[]).map((row) => row.place),
  };
}

function isPeriod(value: unknown): value is Period {
  return periods.some((period) => value === period);
}

export async function update(db: D1Database, trip: Trip, data: Record<string, unknown>) {
  const { action, place, activity, day, period, visited } = data;
  if (action === "visit" || action === "add") {
    if (typeof place !== "string" || !trip.places.some(({ id }) => id === place)) {
      throw new ApiError(404, "Saved place not found.");
    }
  }
  if (action === "visit") {
    if (typeof visited !== "boolean") throw new ApiError(400, "Choose a visited status.");
    const sql = visited ? "INSERT OR IGNORE INTO visited (trip, place) VALUES (?, ?)" :
      "DELETE FROM visited WHERE trip = ? AND place = ?";
    await db.prepare(sql).bind(trip.id, place).run();
    return;
  }
  if (action !== "add" && action !== "move") throw new ApiError(400, "Unknown itinerary action.");
  if (typeof day !== "string" || !trip.days.some(({ date }) => date === day) || !isPeriod(period)) {
    throw new ApiError(400, "Choose a valid itinerary day and time of day.");
  }
  if (action === "add") {
    if (trip.activities.some((record) => record.place === place && !["Canceled", "Optional"].includes(record.status))) {
      throw new ApiError(409, "This place is already on the itinerary.");
    }
    const insertion = await db.prepare("INSERT OR IGNORE INTO additions (trip, place, day, period) VALUES (?, ?, ?, ?)")
      .bind(trip.id, place, day, period).run();
    if (!insertion.meta.changes) throw new ApiError(409, "This place is already on the itinerary.");
    return;
  }

  const record = trip.activities.find(({ id }) => id === activity);
  if (record) {
    if (record.booking || ["Booked", "Canceled"].includes(record.status) || record.flexibility === "Fixed reservation") {
      throw new ApiError(409, "Fixed reservations can only be changed with the provider.");
    }
    await db.prepare(`
      INSERT INTO moves (trip, activity, day, period) VALUES (?, ?, ?, ?)
      ON CONFLICT(trip, activity) DO UPDATE SET day = excluded.day, period = excluded.period
    `).bind(trip.id, record.id, day, period).run();
    return;
  }
  if (typeof activity === "string" && activity.startsWith("saved:")) {
    const result = await db.prepare("UPDATE additions SET day = ?, period = ? WHERE trip = ? AND place = ?")
      .bind(day, period, trip.id, activity.slice(6)).run();
    if (result.meta.changes) return;
  }
  throw new ApiError(404, "Activity not found.");
}
