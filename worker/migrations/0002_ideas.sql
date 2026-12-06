CREATE TABLE IF NOT EXISTS ideas (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 1,
    day TEXT,
    period TEXT CHECK (period IN ('Morning', 'Afternoon', 'Evening')),
    visited INTEGER NOT NULL DEFAULT 0 CHECK (visited IN (0, 1)),
    CHECK ((day IS NULL) = (period IS NULL)),
    PRIMARY KEY (trip, id)
);
