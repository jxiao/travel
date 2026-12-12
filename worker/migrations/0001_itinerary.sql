CREATE TABLE IF NOT EXISTS trip_catalog (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    document TEXT NOT NULL CHECK (json_valid(document))
);

CREATE TABLE IF NOT EXISTS trip_seeds (
    id TEXT PRIMARY KEY,
    document TEXT NOT NULL CHECK (json_valid(document))
);

CREATE TABLE IF NOT EXISTS moves (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    activity TEXT NOT NULL,
    day TEXT NOT NULL,
    period TEXT NOT NULL CHECK (period IN ('Morning', 'Afternoon', 'Evening')),
    PRIMARY KEY (trip, activity)
);

CREATE TABLE IF NOT EXISTS additions (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    place TEXT NOT NULL,
    day TEXT NOT NULL,
    period TEXT NOT NULL CHECK (period IN ('Morning', 'Afternoon', 'Evening')),
    PRIMARY KEY (trip, place)
);

CREATE TABLE IF NOT EXISTS visited (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    place TEXT NOT NULL,
    PRIMARY KEY (trip, place)
);
