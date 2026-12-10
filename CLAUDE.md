# Going Once — project brief

Live auction game for pre-testing ads with a real audience. Plain HTML/CSS/JS (ES modules, no build step), Supabase for sync (polling ~1 s), hosted on GitHub Pages from `main`.

## Problem
AI makes campaigns faster and cheaper, but audiences often find AI ads soulless, and normal pre-tests miss it (Coca-Cola's AI ads scored top marks in testing yet were mocked publicly). Teams also overrate their own gut: marketers pick the better-selling ad only ~51% of the time (Hartnett et al. 2016), and 82% of ad execs think young consumers like AI ads vs 45% who do (IAB 2026).

## Theory
Jagged frontier (AI is good at some tasks, bad at others), rapid prototyping and testing with real users, confirmation bias.

## Concept
The team uploads 2–4 versions of one ad (e.g. AI-made, hybrid, human-made). Each teammate seals an estimate of how the audience's 100 points will split across the versions. The audience joins on their phones by QR code and gets 100 points to bid on the versions they'd trust most, one lot at a time, without knowing who made which. The big screen shows "Going once… going twice… SOLD!", then a reveal: winning lot → who made each version → sealed team estimates vs reality.

## Stack
- Files: index.html, host.html, bid.html, config.js, shared.js, host.js, bid.js, style.css, supabase/schema.sql, README.md
- Supabase JS: https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm ; QR: qrcode-generator from cdn.jsdelivr.net
- Run locally: `python3 -m http.server 8000`

## Supabase (already created, schema applied — do NOT recreate)
- URL: https://daunqfdblifsglmrlwop.supabase.co
- Publishable key: sb_publishable_rg1dFKNLWODa_J4cNRt9kw_9gtnuosF (in config.js)
- rooms(code text pk [A-Z0-9 4–8], brand, phase in setup|lobby|preview|lot|sold|reveal, current_lot int, lot_ends_at timestamptz, lots jsonb [{title,image_url,text,maker:'AI'|'Hybrid'|'Human', media?:'image'|'video'}] (image_url holds an image OR video URL; media set on upload, else detected from extension), estimates jsonb [{name, split:[numbers summing to 100]}], reveal_step int, created_at)
- bids(room, lot 0–9, bidder, nickname ≤30, points 0–100, updated_at; pk room+lot+bidder). RLS: insert/update only while rooms.phase='lot' and current_lot=lot.
- bidders(room, bidder, nickname, joined_at; pk room+bidder). Insert + select only (no update).
- Public storage bucket "lots" (insert + select).
- Full definition documented in supabase/schema.sql.

## Flow
1. index.html: start an auction (host.html) or join with code (bid.html?room=CODE).
2. Host setup: random 4-letter room, ?room=CODE in URL (refresh resumes). Brand, 2–4 lots: title, image (upload or URL), optional text, maker (hidden from audience).
3. Sealed estimates: teammates seal their OWN guesses on their phones via the team QR (bid.html?room=CODE&seal=1) or by entering the room code: while phase='setup', bid.html?room=CODE goes to the seal screen (bidder=1 skips it). Host shows QR + big code, no link; envelopes appear live. Host never types names/splits.
4. Lobby: shuffle lot order, big QR, code, live bidder count.
5. Catalogue preview on big screen and phones.
6. Each lot: 20 s countdown, live points, bidder count → "Going once… Going twice… SOLD!" with gavel, bids lock, "Lot N SOLD for X points", next lot.
7. Phones: optional nickname ("Grab a paddle", Paddle #N), follow host phase; +10 / −10 / All in chips, 100 points total across all lots, debounced upsert.
8. Reveal (one step per click): ranking bars → maker flip → envelopes (estimate vs actual, error, ✅ Called it / ❌ Gut was wrong) → 3 rule-based Auctioneer's notes → New auction.

## Live
- https://mantaskova10.github.io/going-once/ (repo mantaskova10/going-once, Pages from main /). gh CLI at ~/.local/bin/gh.

## Design
Auction-house: dark background, gold accents, serif headings, dramatic on a projector. Phones mobile-first, big tap targets, one decision per screen, under 60 s, plain words. No login anywhere.

## Conventions / decisions
- rooms.estimates is written by several phones at once: always use casUpdate() (compare-and-swap on estimates/lots/phase) from shared.js, never a blind update. Estimates only accepted while phase='setup'.
- Cache busting: every local script/import carries ?v=N (html script tags, style.css links + imports in host.js, bid.js, shared.js, index.html). Bump N everywhere on each deploy (GitHub Pages caches 10 min); all files must use the same N or modules load twice.
- Lots can be images or videos: shared.js mediaHtml()/startVideos(). Big screen plays with sound (falls back to muted + button); phones muted inline, tap for sound. 50 MB upload cap.
- Shuffling lots in the lobby also reorders every estimate's split so indexes stay aligned.
- "Called it" = the teammate's highest estimate was on the winning lot. Error = sum of |estimate − actual share| / 2 (points misplaced).
- The host browser is the clock: it moves phase lot → sold when lot_ends_at passes.
