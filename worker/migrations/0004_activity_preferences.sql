CREATE TABLE IF NOT EXISTS activity_preferences (
    trip TEXT NOT NULL REFERENCES trip_seeds(id),
    activity TEXT NOT NULL,
    optional INTEGER NOT NULL DEFAULT 0 CHECK (optional IN (0, 1)),
    priority INTEGER NOT NULL DEFAULT 0 CHECK (priority IN (0, 1)),
    PRIMARY KEY (trip, activity)
);

CREATE TRIGGER IF NOT EXISTS clean_deleted_idea_preference AFTER DELETE ON ideas
BEGIN
    DELETE FROM activity_preferences WHERE trip = OLD.trip AND activity = 'saved:' || OLD.id;
END;
