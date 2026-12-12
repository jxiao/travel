CREATE TABLE IF NOT EXISTS task_states (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    task TEXT NOT NULL,
    done INTEGER NOT NULL CHECK (done IN (0, 1)),
    PRIMARY KEY (trip, task)
);
