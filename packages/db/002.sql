ALTER TABLE collections ADD COLUMN IF NOT EXISTS position_index integer;
ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS icon text;
ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS starred boolean;
ALTER TABLE owner_account ADD COLUMN IF NOT EXISTS backed_up bigint;
ALTER TABLE owner_account ADD COLUMN IF NOT EXISTS backup_time timestamptz;
ALTER TABLE owner_account ADD COLUMN IF NOT EXISTS backup_error text;
CREATE TABLE IF NOT EXISTS documents(
 id uuid primary key default gen_random_uuid(),
 bookmark uuid not null references bookmarks on delete cascade,
 url text, title text not null default '', summary text not null default '', cover text not null default '',
 body text not null default '', mime text not null default 'text/html', digest text,
 state text not null default 'queued', error text, changed timestamptz default now()
);
ALTER TABLE documents ADD COLUMN IF NOT EXISTS doh_once boolean not null default false;
CREATE UNIQUE INDEX IF NOT EXISTS archive_per_url ON documents(bookmark,url);
CREATE INDEX IF NOT EXISTS docs_of ON documents(bookmark);
CREATE TABLE IF NOT EXISTS blobs(digest text primary key, data bytea not null);
DO $$ BEGIN
 IF exists(select 1 from pg_available_extensions where name='pg_trgm') THEN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX IF NOT EXISTS docs_fulltext ON documents USING gin (lower(body) gin_trgm_ops);
 END IF;
END $$;
CREATE OR REPLACE FUNCTION queue_page() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO documents(bookmark,url) values(new.id,new.url) on conflict do nothing;
 RETURN new;
END $$;
CREATE OR REPLACE TRIGGER queue_page AFTER INSERT OR UPDATE OF url ON bookmarks FOR EACH ROW EXECUTE FUNCTION queue_page();
INSERT INTO documents(bookmark,url) SELECT id,url FROM bookmarks ON CONFLICT DO NOTHING;
-- Keep source IDs and metadata with the bookmark across backup and restore.
ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS raindrop jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS bookmark_raindrop_id ON bookmarks ((raindrop->>'id')) WHERE raindrop IS NOT NULL;
-- Dead-link diagnostics from manual checks; not part of backups or revision history.
CREATE TABLE IF NOT EXISTS link_checks(
 bookmark uuid primary key references bookmarks on delete cascade,
 url text not null,
 state text not null,
 kind text not null,
 status integer,
 error text,
 streak integer not null default 0,
 checked_at timestamptz not null default now()
);
-- Per-bookmark reminder; stored on bookmarks so it follows backup, restore and version checks.
ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS remind_at timestamptz;
CREATE INDEX IF NOT EXISTS bookmark_remind ON bookmarks(remind_at) WHERE remind_at IS NOT NULL;
-- Archived-body highlights and their text annotations, with quote anchors for relocation.
CREATE TABLE IF NOT EXISTS highlights(
 id uuid primary key default gen_random_uuid(),
 bookmark uuid not null references bookmarks on delete cascade,
 document uuid not null references documents on delete cascade,
 url text not null default '',
 exact text not null,
 prefix text not null default '',
 suffix text not null default '',
 start_offset integer not null default 0,
 end_offset integer not null default 0,
 color text not null default 'yellow' check (color in ('yellow','green','blue','pink')),
 created timestamptz not null default now(),
 updated timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS highlights_of ON highlights(bookmark);
CREATE INDEX IF NOT EXISTS highlights_doc ON highlights(document);
CREATE TABLE IF NOT EXISTS annotations(
 id uuid primary key default gen_random_uuid(),
 highlight uuid not null references highlights on delete cascade,
 body text not null default '',
 version int not null default 1,
 created timestamptz not null default now(),
 updated timestamptz not null default now()
);
CREATE INDEX IF NOT EXISTS annotations_of ON annotations(highlight);
ALTER TABLE bookmarks ADD COLUMN IF NOT EXISTS position_index integer;
ALTER TABLE owner_account ADD COLUMN IF NOT EXISTS totp_secret text;
ALTER TABLE owner_account ADD COLUMN IF NOT EXISTS totp_enabled boolean not null default false;
