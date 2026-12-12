CREATE TABLE IF NOT EXISTS training_windows (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    day TEXT NOT NULL,
    traveler TEXT NOT NULL,
    notes TEXT NOT NULL,
    PRIMARY KEY (trip, day, traveler)
);

CREATE TABLE IF NOT EXISTS activity_states (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    activity TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('planned', 'booked', 'skipped')),
    PRIMARY KEY (trip, activity)
);
