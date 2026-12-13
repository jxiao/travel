import { fixedActivity, periods, type Catalog, type Idea, type Period, type SharedPlan, type Trip } from "../src/models.js";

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
  type TaskRow = { task: string; done: number };
  type PreferenceRow = { activity: string; optional: number; priority: number };
  type StateRow = NonNullable<SharedPlan["activityStates"]>[number];
  type TrainingRow = NonNullable<SharedPlan["training"]>[number];
  const [moves, additions, visited, ideas, checklist, preferences, states, training] =
    await db.batch<PlanRow | IdeaRow | TaskRow | PreferenceRow | StateRow | TrainingRow>([
    db.prepare("SELECT activity, day, period FROM moves WHERE trip = ? ORDER BY activity").bind(id),
    db.prepare("SELECT place, day, period FROM additions WHERE trip = ? ORDER BY place").bind(id),
    db.prepare("SELECT place FROM visited WHERE trip = ? ORDER BY place").bind(id),
    db.prepare("SELECT id, title, city, notes, address, url, revision, day, period, visited FROM ideas WHERE trip = ? ORDER BY title COLLATE NOCASE, id").bind(id),
    db.prepare("SELECT task, done FROM task_states WHERE trip = ? ORDER BY task").bind(id),
    db.prepare("SELECT activity, optional, priority FROM activity_preferences WHERE trip = ? ORDER BY activity").bind(id),
    db.prepare("SELECT activity, state FROM activity_states WHERE trip = ? ORDER BY activity").bind(id),
    db.prepare("SELECT day, traveler, notes FROM training_windows WHERE trip = ? ORDER BY day, traveler").bind(id),
  ]);
  const ideaRows = ideas.results as IdeaRow[];
  return {
    reservations: (await db.prepare("SELECT activity,reservation FROM stop_reservations WHERE trip=?").bind(id).all<{activity:string; reservation:"Needs booking"|"Walk-in"}>()).results,
    moves: moves.results as SharedPlan["moves"],
    additions: [...additions.results as SharedPlan["additions"],
      ...ideaRows.flatMap(({ id: place, day, period }) => day && period ? [{ place, day, period }] : [])],
    visited: [...(visited.results as { place: string }[]).map(({ place }) => place),
      ...ideaRows.filter((idea) => idea.visited).map((idea) => idea.id)],
    ideas: ideaRows.map(({ id, title, city, notes, address, url, revision }) => ({ id, title, city, notes, address, url, revision })),
    checklist: (checklist.results as TaskRow[]).map(({ task, done }) => ({ task, done: Boolean(done) })),
    activityPreferences: (preferences.results as PreferenceRow[]).map(({ activity, optional, priority }) => ({
      activity, optional: Boolean(optional), priority: Boolean(priority),
    })),
    activityStates: states.results as StateRow[],
    training: training.results as TrainingRow[],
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
  let day: string | null = null;
  let period: Period | null = null;
  if (data.slot !== undefined) {
    const slot = typeof data.slot === "object" && data.slot ? data.slot as Record<string, unknown> : {};
    if (revision !== 0 || typeof slot.day !== "string" || !trip.days.some(({ date }) => date === slot.day) || !isPeriod(slot.period)) {
      throw new ApiError(400, "Choose a valid itinerary day and time of day.");
    }
    day = slot.day;
    period = slot.period;
  }
  const result = revision === 0
    ? await db.prepare("INSERT OR IGNORE INTO ideas (trip, id, title, city, notes, address, url, day, period) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(trip.id, place, title, city, notes, address, url, day, period).run()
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
  if (action === "reservation") {
    const value = data.reservation;
    if (typeof activity !== "string" || (value !== "Walk-in" && value !== "Needs booking")) throw new ApiError(400, "Choose a reservation status.");
    const record = trip.activities.find(a => a.id === activity);
    if (record && (fixedActivity(record) || record.status === "Canceled")) throw new ApiError(409, "This commitment is locked.");
    const saved = activity.startsWith("saved:") ? activity.slice(6) : "";
    const result = await db.prepare(`INSERT INTO stop_reservations SELECT ?,?,? WHERE
      (? OR EXISTS(SELECT 1 FROM additions WHERE trip=? AND place=?) OR EXISTS(SELECT 1 FROM ideas WHERE trip=? AND id=? AND day IS NOT NULL))
      AND NOT EXISTS(SELECT 1 FROM activity_states WHERE trip=? AND activity=? AND state='booked')
      ON CONFLICT(trip,activity) DO UPDATE SET reservation=excluded.reservation`)
      .bind(trip.id,activity,value,Number(Boolean(record)),trip.id,saved,trip.id,saved,trip.id,activity).run();
    if (!result.meta.changes) throw new ApiError(409, "Refresh the stop before changing its reservation.");
    return;
  }
  if (action === "training") {
    const { traveler } = data;
    const date = trip.days.find(({ date }) => date === day);
    if (!date?.training || typeof traveler !== "string" || !Object.hasOwn(date.training, traveler)) {
      throw new ApiError(404, "Training window could not be found.");
    }
    const notes = ideaText(data.notes, 400, "Training window");
    if (!notes) throw new ApiError(400, "Enter a training window or a rest note.");
    await db.prepare(`INSERT INTO training_windows (trip, day, traveler, notes) VALUES (?, ?, ?, ?)
      ON CONFLICT(trip, day, traveler) DO UPDATE SET notes = excluded.notes`).bind(trip.id, day, traveler, notes).run();
    return;
  }
  if (action === "activity-state") {
    const { state } = data;
    if (typeof activity !== "string" || (state !== null && state !== "planned" && state !== "booked" && state !== "skipped")) {
      throw new ApiError(400, "Choose a valid activity status.");
    }
    const record = trip.activities.find(({ id }) => id === activity);
    if (record && (fixedActivity(record) || record.status === "Canceled")) {
      throw new ApiError(409, "This commitment is locked.");
    }
    if (!record && !activity.startsWith("saved:")) throw new ApiError(404, "Activity not found.");
    if (state === null) {
      await db.prepare("DELETE FROM activity_states WHERE trip = ? AND activity = ?").bind(trip.id, activity).run();
      return;
    }
    const statement = record
      ? db.prepare(`INSERT INTO activity_states (trip, activity, state) VALUES (?, ?, ?)
          ON CONFLICT(trip, activity) DO UPDATE SET state = excluded.state`).bind(trip.id, activity, state)
      : db.prepare(`INSERT INTO activity_states (trip, activity, state)
          SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM additions WHERE trip = ? AND place = ?)
            OR EXISTS (SELECT 1 FROM ideas WHERE trip = ? AND id = ? AND day IS NOT NULL)
          ON CONFLICT(trip, activity) DO UPDATE SET state = excluded.state`)
        .bind(trip.id, activity, state, trip.id, activity.slice(6), trip.id, activity.slice(6));
    if (!(await statement.run()).meta.changes) throw new ApiError(409, "This stop is no longer scheduled.");
    return;
  }
  if (action === "set-task") {
    const { task, done } = data;
    if (typeof task !== "string" || !trip.tasks.some(({ id, status }) => id === task && status !== "Canceled")) {
      throw new ApiError(404, "Checklist item not found.");
    }
    if (typeof done !== "boolean") throw new ApiError(400, "Choose a checklist status.");
    await db.prepare(`INSERT INTO task_states (trip, task, done) VALUES (?, ?, ?)
      ON CONFLICT(trip, task) DO UPDATE SET done = excluded.done`).bind(trip.id, task, Number(done)).run();
    return;
  }
  if (action === "activity-preference") {
    const { preference, enabled } = data;
    if ((preference !== "optional" && preference !== "priority") || typeof enabled !== "boolean" || typeof activity !== "string") {
      throw new ApiError(400, "Choose a valid plan preference.");
    }
    const record = trip.activities.find(({ id }) => id === activity);
    const saved = !record && activity.startsWith("saved:") ? activity.slice(6) : undefined;
    if (saved) {
      const result = await db.prepare(`INSERT INTO activity_preferences (trip, activity, ${preference})
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM additions WHERE trip = ? AND place = ?)
          OR EXISTS (SELECT 1 FROM ideas WHERE trip = ? AND id = ? AND day IS NOT NULL)
        ON CONFLICT(trip, activity) DO UPDATE SET ${preference} = excluded.${preference}`)
        .bind(trip.id, activity, Number(enabled), trip.id, saved, trip.id, saved).run();
      if (!result.meta.changes) throw new ApiError(409, "This stop is no longer scheduled.");
      return;
    }
    if (!record || fixedActivity(record) || ["Canceled", "Optional"].includes(record.status) ||
        (preference === "optional" && record.time && !await db.prepare(
          "SELECT 1 FROM moves WHERE trip=? AND activity=? AND (day<>? OR period<>?)"
        ).bind(trip.id, activity, record.date, record.period).first())) {
      throw new ApiError(409, "Only flexible activities can be changed this way.");
    }
    await db.prepare(`INSERT INTO activity_preferences (trip, activity, ${preference}) VALUES (?, ?, ?)
      ON CONFLICT(trip, activity) DO UPDATE SET ${preference} = excluded.${preference}`).bind(trip.id, activity, Number(enabled)).run();
    return;
  }
  if (action === "save-idea" || action === "delete-idea") return saveIdea(db, trip, data);
  if (action === "unschedule") {
    if (typeof place !== "string") throw new ApiError(404, "Saved place not found.");
    const clearState = db.prepare("DELETE FROM activity_states WHERE trip = ? AND activity = ?").bind(trip.id, "saved:" + place);
    if (isIdeaId(place)) {
      const [result] = await db.batch([db.prepare("UPDATE ideas SET day = NULL, period = NULL WHERE trip = ? AND id = ?")
        .bind(trip.id, place), clearState]);
      if (!result.meta.changes) throw new ApiError(404, "Idea not found. Reload the trip to see the latest changes.");
      return;
    }
    if (typeof place !== "string" || !trip.places.some(({ id }) => id === place)) {
      throw new ApiError(404, "Saved place not found.");
    }
    await db.batch([db.prepare("DELETE FROM additions WHERE trip = ? AND place = ?").bind(trip.id, place), clearState]);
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
    if (fixedActivity(record) || record.status === "Canceled") {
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
