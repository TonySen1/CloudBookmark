CREATE TABLE IF NOT EXISTS owner_account (
 id int primary key check(id=1), username text not null, password_hash text not null,
 revision bigint not null default 0, dirty_since timestamptz, backup_due timestamptz
);
CREATE TABLE IF NOT EXISTS sessions (
 id uuid primary key default gen_random_uuid(), digest text unique not null, expires timestamptz not null
);
CREATE TABLE IF NOT EXISTS collections (
 id uuid primary key default gen_random_uuid(), title text not null,
 parent uuid references collections on delete restrict, created timestamptz default now()
);
CREATE INDEX IF NOT EXISTS collection_parent ON collections(parent);
CREATE TABLE IF NOT EXISTS bookmarks (
 id uuid primary key default gen_random_uuid(), url text not null, title text not null, note text not null default '',
 collection uuid references collections on delete set null, trashed timestamptz,
 created timestamptz default clock_timestamp(), version int not null default 1
);
CREATE INDEX IF NOT EXISTS library_view ON bookmarks(collection,created desc);
CREATE INDEX IF NOT EXISTS url_lookup ON bookmarks USING hash(url) WHERE trashed IS NULL;
CREATE TABLE IF NOT EXISTS tags(id uuid primary key default gen_random_uuid(), name text not null);
CREATE UNIQUE INDEX IF NOT EXISTS tag_norm ON tags(lower(name));
CREATE TABLE IF NOT EXISTS bookmark_tags (
 bookmark uuid references bookmarks on delete cascade, tag uuid references tags on delete cascade,
 primary key(bookmark,tag)
);
CREATE TABLE IF NOT EXISTS requests (key uuid primary key, fingerprint text not null, result jsonb not null);
CREATE TABLE IF NOT EXISTS changes (revision bigint primary key, action text not null, entity uuid, occurred timestamptz default clock_timestamp());
