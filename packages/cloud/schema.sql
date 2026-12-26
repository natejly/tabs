-- Tabs Cloud (D1). Every `data` and `head` is sealed on the owner's computer; the names, sizes, times and computer names are not.
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v);
INSERT OR IGNORE INTO meta(k, v) VALUES ('seq', 0), ('bytes', 0);
CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS items(space TEXT NOT NULL, key TEXT NOT NULL, seq INTEGER NOT NULL, upload TEXT NOT NULL, parts INTEGER NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, device TEXT NOT NULL, gone INTEGER NOT NULL DEFAULT 0, head TEXT NOT NULL DEFAULT '', PRIMARY KEY(space, key));
CREATE INDEX IF NOT EXISTS items_seq ON items(space, seq);
CREATE INDEX IF NOT EXISTS items_upload ON items(upload);
CREATE TABLE IF NOT EXISTS parts(upload TEXT NOT NULL, n INTEGER NOT NULL, size INTEGER NOT NULL, at INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(upload, n));
