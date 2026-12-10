-- Going Once — Supabase schema (documentation).
-- This schema is ALREADY APPLIED to project daunqfdblifsglmrlwop. Do not re-run it there.
-- Use it to recreate the backend in a fresh Supabase project (SQL editor → run once).
-- There is no login: the anonymous publishable key is used, and RLS keeps writes sensible.

-- Rooms: one per auction. The host browser is the only writer in practice.
create table if not exists public.rooms (
  code         text primary key check (code ~ '^[A-Z0-9]{4,8}$'),
  brand        text not null default '',
  phase        text not null default 'setup'
               check (phase in ('setup','lobby','preview','lot','sold','reveal')),
  current_lot  int  not null default 0,
  lot_ends_at  timestamptz,
  -- [{ "title": text, "image_url": text, "text": text, "maker": "AI" | "Hybrid" | "Human" }]
  lots         jsonb not null default '[]'::jsonb,
  -- [{ "name": text, "split": [numbers summing to 100, one per lot, same order as lots] }]
  estimates    jsonb not null default '[]'::jsonb,
  reveal_step  int  not null default 0,
  created_at   timestamptz not null default now()
);

-- Bids: one row per bidder per lot; phones upsert on every (debounced) tap.
create table if not exists public.bids (
  room        text not null references public.rooms(code) on delete cascade,
  lot         int  not null check (lot between 0 and 9),
  bidder      text not null check (char_length(bidder) between 4 and 64),
  nickname    text not null default '' check (char_length(nickname) <= 30),
  points      int  not null check (points between 0 and 100),
  updated_at  timestamptz not null default now(),
  primary key (room, lot, bidder)
);

-- Bidders: who grabbed a paddle. Paddle # = position by joined_at.
create table if not exists public.bidders (
  room       text not null references public.rooms(code) on delete cascade,
  bidder     text not null check (char_length(bidder) between 4 and 64),
  nickname   text not null default '' check (char_length(nickname) <= 30),
  joined_at  timestamptz not null default now(),
  primary key (room, bidder)
);

alter table public.rooms   enable row level security;
alter table public.bids    enable row level security;
alter table public.bidders enable row level security;

-- Rooms: anyone can read, create and update (no accounts; room codes act as the key).
create policy rooms_read   on public.rooms for select to anon, authenticated using (true);
create policy rooms_insert on public.rooms for insert to anon, authenticated with check (true);
create policy rooms_update on public.rooms for update to anon, authenticated using (true) with check (true);

-- Bids: readable by all; writable only while that lot is open for bidding.
create policy bids_read on public.bids for select to anon, authenticated using (true);
create policy bids_insert on public.bids for insert to anon, authenticated
  with check (exists (select 1 from public.rooms r
                      where r.code = bids.room and r.phase = 'lot' and r.current_lot = bids.lot));
create policy bids_update on public.bids for update to anon, authenticated
  using      (exists (select 1 from public.rooms r
                      where r.code = bids.room and r.phase = 'lot' and r.current_lot = bids.lot))
  with check (exists (select 1 from public.rooms r
                      where r.code = bids.room and r.phase = 'lot' and r.current_lot = bids.lot));

-- Bidders: read + join only (no edits).
create policy bidders_read   on public.bidders for select to anon, authenticated using (true);
create policy bidders_insert on public.bidders for insert to anon, authenticated with check (true);

-- Storage: public bucket "lots" for ad images (uploaded as <ROOM>/<timestamp>-<rand>.<ext>).
insert into storage.buckets (id, name, public) values ('lots', 'lots', true)
  on conflict (id) do nothing;
create policy lots_read   on storage.objects for select to anon, authenticated using (bucket_id = 'lots');
create policy lots_upload on storage.objects for insert to anon, authenticated with check (bucket_id = 'lots');
