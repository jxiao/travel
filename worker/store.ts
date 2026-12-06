import { periods, type Catalog, type Idea, type Period, type SharedPlan, type Trip } from "../src/models.js";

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
  type IdeaRow = Idea & { day: string | null; period: Period | null; visited: number };
  const [moves, additions, visited, ideas] = await db.batch<PlanRow | IdeaRow>([
    db.prepare("SELECT activity, day, period FROM moves WHERE trip = ? ORDER BY activity").bind(id),
    db.prepare("SELECT place, day, period FROM additions WHERE trip = ? ORDER BY place").bind(id),
    db.prepare("SELECT place FROM visited WHERE trip = ? ORDER BY place").bind(id),
    db.prepare("SELECT id, title, city, notes, address, url, revision, day, period, visited FROM ideas WHERE trip = ? ORDER BY title COLLATE NOCASE, id").bind(id),
  ]);
  const ideaRows = ideas.results as IdeaRow[];
  return {
    moves: moves.results as SharedPlan["moves"],
    additions: [...additions.results as SharedPlan["additions"],
      ...ideaRows.flatMap(({ id: place, day, period }) => day && period ? [{ place, day, period }] : [])],
    visited: [...(visited.results as { place: string }[]).map(({ place }) => place),
      ...ideaRows.filter((idea) => idea.visited).map((idea) => idea.id)],
    ideas: ideaRows.map(({ id, title, city, notes, address, url, revision }) => ({ id, title, city, notes, address, url, revision })),
  };
}

function isPeriod(value: unknown): value is Period {
  return periods.some((period) => value === period);
}

function isIdeaId(value: unknown): value is string {
  return typeof value === "string" && /^idea:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
}

function ideaText(value: unknown, maximum: number, label: string) {
  if (typeof value !== "string" || value.trim().length > maximum) {
    throw new ApiError(400, `${label} must be ${maximum} characters or fewer.`);
  }
  if (value.includes("\u0000")) throw new ApiError(400, `${label} contains an invalid character.`);
  return value.trim();
}

async function saveIdea(db: D1Database, trip: Trip, data: Record<string, unknown>) {
  const { action, place, revision } = data;
  if (!isIdeaId(place) || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) {
    throw new ApiError(400, "Invalid idea. Reopen the form and try again.");
  }
  if (action === "delete-idea") {
    const result = await db.prepare("DELETE FROM ideas WHERE trip = ? AND id = ? AND revision = ? AND day IS NULL")
      .bind(trip.id, place, revision).run();
    if (!result.meta.changes) {
      const exists = await db.prepare("SELECT 1 FROM ideas WHERE trip = ? AND id = ?").bind(trip.id, place).first();
      if (exists) throw new ApiError(409, "This idea changed or was scheduled. Reload the trip and try again.");
    }
    return;
  }
  const title = ideaText(data.title, 120, "Name");
  const city = ideaText(data.city, 80, "City or area");
  const notes = ideaText(data.notes, 500, "Notes");
  const address = ideaText(data.address, 240, "Address");
  const url = ideaText(data.url, 500, "Link");
  if (!title) throw new ApiError(400, "Enter a name for this idea.");
  if (url) {
    const parsed = URL.parse(url);
    if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) {
      throw new ApiError(400, "Enter an HTTPS link or leave the link blank.");
    }
  }
  const result = revision === 0
    ? await db.prepare("INSERT OR IGNORE INTO ideas (trip, id, title, city, notes, address, url) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(trip.id, place, title, city, notes, address, url).run()
    : await db.prepare("UPDATE ideas SET title = ?, city = ?, notes = ?, address = ?, url = ?, revision = revision + 1 WHERE trip = ? AND id = ? AND revision = ?")
      .bind(title, city, notes, address, url, trip.id, place, revision).run();
  if (result.meta.changes) return;
  const current = await db.prepare("SELECT revision, title, city, notes, address, url FROM ideas WHERE trip = ? AND id = ?")
    .bind(trip.id, place).first<Idea>();
  if (current?.revision === revision + 1 && current.title === title && current.city === city && current.notes === notes && current.address === address && current.url === url) return;
  throw new ApiError(409, "This idea changed. Reload the trip before editing again.");
}

export async function update(db: D1Database, trip: Trip, data: Record<string, unknown>) {
  const { action, place, activity, day, period, visited } = data;
  if (action === "save-idea" || action === "delete-idea") return saveIdea(db, trip, data);
  if (action === "unschedule") {
    if (isIdeaId(place)) {
      const result = await db.prepare("UPDATE ideas SET day = NULL, period = NULL WHERE trip = ? AND id = ?")
        .bind(trip.id, place).run();
      if (!result.meta.changes) throw new ApiError(404, "Idea not found. Reload the trip to see the latest changes.");
      return;
    }
    if (typeof place !== "string" || !trip.places.some(({ id }) => id === place)) {
      throw new ApiError(404, "Saved place not found.");
    }
    await db.prepare("DELETE FROM additions WHERE trip = ? AND place = ?").bind(trip.id, place).run();
    return;
  }
  const idea = isIdeaId(place);
  if ((action === "visit" || action === "add") && !idea) {
    if (typeof place !== "string" || !trip.places.some(({ id }) => id === place)) {
      throw new ApiError(404, "Saved place not found.");
    }
  }
  if (action === "visit") {
    if (typeof visited !== "boolean") throw new ApiError(400, "Choose a visited status.");
    if (idea) {
      const result = await db.prepare("UPDATE ideas SET visited = ? WHERE trip = ? AND id = ?")
        .bind(Number(visited), trip.id, place).run();
      if (!result.meta.changes) throw new ApiError(404, "Idea not found. Reload the trip to see the latest changes.");
      return;
    }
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
    if (idea) {
      const result = await db.prepare("UPDATE ideas SET day = ?, period = ? WHERE trip = ? AND id = ? AND day IS NULL")
        .bind(day, period, trip.id, place).run();
      if (!result.meta.changes) throw new ApiError(409, "This idea changed or was scheduled. Reload the trip to see the latest changes.");
      return;
    }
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
    const savedPlace = activity.slice(6);
    if (isIdeaId(savedPlace)) {
      const result = await db.prepare("UPDATE ideas SET day = ?, period = ? WHERE trip = ? AND id = ? AND day IS NOT NULL")
        .bind(day, period, trip.id, savedPlace).run();
      if (!result.meta.changes) throw new ApiError(409, "This idea is no longer on the itinerary. Reload the trip to see the latest changes.");
      return;
    }
    const result = await db.prepare("UPDATE additions SET day = ?, period = ? WHERE trip = ? AND place = ?")
      .bind(day, period, trip.id, savedPlace).run();
    if (result.meta.changes) return;
  }
  throw new ApiError(404, "Activity not found.");
}
