CREATE TABLE trip_feedback (
  id TEXT PRIMARY KEY, trip TEXT NOT NULL REFERENCES trip_seeds(id),
  owner TEXT NOT NULL, stop TEXT, note TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX feedback_by_traveler ON trip_feedback(trip, owner, created);
CREATE TABLE stop_reservations (
  trip TEXT NOT NULL, activity TEXT NOT NULL, reservation TEXT NOT NULL CHECK(reservation IN ('Needs booking','Walk-in')),
  PRIMARY KEY(trip, activity)
);
