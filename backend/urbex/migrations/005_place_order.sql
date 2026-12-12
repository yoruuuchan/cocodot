CREATE TABLE place_order (
    list_name TEXT NOT NULL CHECK (list_name IN ('pinned', 'saved')),
    position INTEGER NOT NULL CHECK (position >= 0),
    place_id TEXT NOT NULL REFERENCES places (id) ON DELETE CASCADE,
    PRIMARY KEY (list_name, position),
    UNIQUE (list_name, place_id)
);

CREATE INDEX place_order_place_id ON place_order (place_id);
