# Going Once — project brief

Live auction game for pre-testing ads with a real audience. Plain HTML/CSS/JS (ES modules, no build step), Supabase for sync (polling ~1 s), hosted on GitHub Pages from `main`.

## Problem
AI makes campaigns faster and cheaper, but audiences often find AI ads soulless, and normal pre-tests miss it (Coca-Cola's AI ads scored top marks in testing yet were mocked publicly). Teams also overrate their own gut: marketers pick the better-selling ad only ~51% of the time (Hartnett et al. 2016), and 82% of ad execs think young consumers like AI ads vs 45% who do (IAB 2026).

## Theory
Jagged frontier (AI is good at some tasks, bad at others), rapid prototyping and testing with real users, confirmation bias.

## Concept (original brief — sealed estimates since removed, see Flow)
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

## Flow (as the user wants it, 2026-12-10)
1. Host creates the auction and adds all ads, THEN gets the code + QR (lobby). No sealed-estimates step: the user found it confusing and removed it.
2. People join via QR or the 4-letter code on the main page. The lobby shows each person who joined (Paddle #N name).
3. Host presses Start whenever ready (lobby → Lot 1 directly; the catalogue/preview phase is no longer used).
4. Each ad is a REAL ascending auction (user asked 2026-12-10): highest bid wins (tie → earliest updated_at), everyone sees the current bid + who holds it, phones bid top+5 / top+10 / All in, can't outbid yourself. 100-point budget per person, only pay for lots you win. Anti-snipe: new top bid in last 5 s resets clock to 5 s (max +30 s; host does this). Shared maths: lotStanding/who/spentOnWins/computeResults in shared.js. Results rank lots by hammer price and say who bought each.
5. Reveal (3 steps: ranking → who made what → notes) shows on the big screen AND every phone.
Every entry screen offers "Start your own auction" so one link serves everyone.
- rooms.estimates is now always [] (column kept; schema unchanged).

## Live
- https://goingonce-app.github.io/ (repo goingonce-app/goingonce-app.github.io, GitHub org goingonce-app owned by mantaskova10; Pages from main /). git remote `origin`. gh CLI at ~/.local/bin/gh.
- The old address mantaskova10.github.io/going-once (remote `old-origin`) now only holds redirect pages to the new one (2026-12-10). Do not push the app there.

## Design
Auction-house: dark background, gold accents, serif headings, dramatic on a projector. Phones mobile-first, big tap targets, one decision per screen, under 60 s, plain words. No login anywhere.

## Conventions / decisions
- Versioning: before each deploy run ./bump-version.sh (bumps version.txt, APP_VERSION in config.js and every ?v= stamp). Phones poll version.txt every 20 s and reload themselves (outside lot/sold) when a newer version is live, because GitHub Pages lets browsers cache pages ~10 min.
- Phones re-poll instantly on visibilitychange/pageshow/online (screen lock, app switch) and redraw if a view throws, so they can't get stuck.
- Lots can be images or videos: shared.js mediaHtml()/startVideos(). Big screen plays with sound (falls back to muted + button); phones muted inline, tap for sound. 50 MB upload cap.
- The host browser is the clock: it moves phase lot → sold when lot_ends_at passes.
