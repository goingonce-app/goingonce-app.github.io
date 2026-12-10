# 🔨 Going Once

**Live:** https://goingonce-app.github.io/

**A live auction where your audience bids on the ads they'd trust most, without knowing who made them.**

Your team puts 2–4 versions of one ad under the hammer (AI-made, hybrid, human-made). The audience joins on their phones by QR code or a 4-letter code, gets 100 points, and bids ad by ad without knowing who made which. The big screen calls *"Going once… going twice… SOLD!"*, then everyone, on the big screen and on their own phone, sees the winner and who made each version.

## The problem

AI makes campaigns faster and cheaper, but audiences often find AI ads soulless, and normal pre-tests miss it: Coca-Cola's AI holiday ads scored top marks in testing yet were mocked publicly. Teams also overrate their own gut. Marketers pick the better-selling ad only about **51%** of the time, no better than a coin flip (Hartnett et al., 2016). And **82%** of ad executives believe young consumers feel positive about AI ads, against **45%** of those consumers who actually do (IAB, 2026).

## Three theories, and how the app uses each

| Theory | What it says | How Going Once uses it |
|---|---|---|
| **Jagged frontier** (Dell'Acqua et al., 2023) | AI is excellent at some tasks and quietly bad at others, and the edge is hard to see in advance. | Versions are tagged AI / Hybrid / Human and tested side by side, blind. The reveal shows on which side of the frontier *this* brief fell, and the Auctioneer's notes say so explicitly. |
| **Rapid prototyping & testing with real users** | Put cheap prototypes in front of real people early and let behaviour, not opinion, decide. | A full test takes about 10 minutes in any room with a projector. No login, no app install, under 60 seconds of effort per audience member. Competing with a scarce budget (100 points, and you only pay for what you win) reveals real preference better than a 1–5 rating. |
| **Confirmation bias** | We notice evidence that confirms what we already believe. | The audience bids *blind*, so their choice isn't coloured by knowing what's AI-made, and the team can't explain the result away: the maker is revealed only after the points are counted. The notes show how decisive the room was and how points split by maker, so a team's prior belief meets hard numbers. |

## How it works

1. **Create** (host.html, from "Start an auction"): add a brand name and 2–4 ads: title, an image **or video** (upload or URL), optional ad text, and *who made it* (hidden from the audience). A refresh resumes the same room (`?room=CODE`).
2. **Share**: press *Done: get the code & QR*. The ad order is shuffled and the big screen shows a QR code, the 4-letter code and everyone who has joined (Paddle #1 Tomas, #2 Ona…).
3. **Join**: people scan the QR, or open the main page and enter the code. They pick an optional nickname, get a paddle and see how it works while they wait.
4. **Start**: the host presses *Start the auction* whenever they're ready. Late joiners can still come in.
5. **Bid** like a real auction: each ad gets 20 seconds. The big screen shows the **current highest bid, who holds it** ("#2 Tomas holds the bid") and the bid ladder. Phones show the same and offer *Bid +5*, *Bid +10* or *All in*; you can't outbid yourself. A new top bid in the last 5 seconds resets the clock to 5 seconds (max +30 s), so nobody gets sniped. → *Going once… Going twice… SOLD to #2 Tomas for 40 points!* → bids lock.
   - **Budget:** everyone has 100 points for the whole auction and **only pays for ads they win**; losing bids cost nothing.
6. **Results**, one click per step, shown on the big screen **and on every phone**: ads ranked by selling price with who bought each ("SOLD to #1 Tomas for 75"; phones say "Won by you") → who made what (flip cards) → three Auctioneer's notes (top price and its maker, biggest bidding war, points paid per maker) → *New auction*.

Every screen also offers **Start your own auction**, so one link works for everyone.

## Videos

A lot can be a video instead of an image: upload an MP4, WebM or MOV (max 50 MB, the Supabase free-plan limit), or paste a direct link to a video file (ending in `.mp4`, `.webm`, `.mov`…). YouTube/Vimeo page links don't work, as they're web pages, not video files.

- **Big screen:** plays large with sound and loops during the countdown. If the browser blocks sound, it plays muted with a "🔊 Tap for sound" button.
- **Phones:** plays muted and inline; tap the video (or the button) for sound.
- **Catalogue, setup and reveal:** a still frame with a ▶ badge.

Tip: H.264 MP4 plays everywhere. iPhone MOV files play on Safari and Chrome but not always in Firefox.

## Tech

- Plain HTML, CSS and JavaScript (ES modules), no build step.
- [Supabase](https://supabase.com) (Postgres + storage) via `@supabase/supabase-js@2` from jsDelivr. Screens sync by polling about once a second.
- QR codes via `qrcode-generator` from jsDelivr.
- Hosted on GitHub Pages from the `main` branch.

```
index.html   landing: start or join
host.html    big screen: setup → lobby → lots → reveal   (host.js)
bid.html     phone: join → bid → follow along            (bid.js)
config.js    Supabase URL + publishable key, timings
shared.js    Supabase client and helpers
style.css    auction-house theme
supabase/schema.sql   tables, RLS policies, storage bucket
```

The host's browser is the clock: when the countdown ends it switches the room to `sold`, and Row Level Security rejects any further bids on that lot.

## Run locally

ES modules need to be served over HTTP (not opened as `file://`):

```bash
python3 -m http.server 8000
```

Open <http://localhost:8000>. To test phones on the same Wi-Fi, open `http://<your-laptop-ip>:8000` on the laptop, so the QR code points to an address phones can reach.

## Deploy

1. Push to the `main` branch of a GitHub repository.
2. On GitHub, go to **Settings → Pages → Build and deployment**, set **Source: Deploy from a branch**, **Branch: `main` / (root)** and save.
3. The site appears at `https://<user>.github.io/<repo>/` after a minute.

To use your own Supabase project, run `supabase/schema.sql` in its SQL editor and put the project URL and publishable key in `config.js`. The publishable key is designed to be public; access is controlled by RLS.

## Known limitations (it's a prototype)

- No accounts: anyone with a room code can read that room's data, including the hidden "maker" field (it's hidden in the UI, not encrypted). Don't use it for confidential creative.
- Point totals per phone are enforced in the browser; RLS only enforces that bids go to the open lot and stay within 0–100.
- Countdowns on phones use the phone's clock; the host's clock decides when bidding actually closes.

## Sources

- IAB (2026). *The AI Ad Gap Widens.* Interactive Advertising Bureau.
- Hartnett, N., Kennedy, R., Sharp, B., & Greenacre, L. (2016). Marketers' intuitions about the sales effectiveness of advertisements. *Journal of Marketing Behavior.*
- Dell'Acqua, F., McFowland, E., Mollick, E., et al. (2023). *Navigating the Jagged Technological Frontier: Field Experimental Evidence of the Effects of AI on Knowledge Worker Productivity and Quality.* Harvard Business School Working Paper / BCG.
- Koning & Voorveld (2025). On audience responses to AI-generated advertising. *Journal of Interactive Advertising.*
