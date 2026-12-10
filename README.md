# 🔨 Going Once

**A live auction where your audience bids on the ads they'd trust most, without knowing who made them.**

Your team puts 2–4 versions of one ad under the hammer (AI-made, hybrid, human-made). Each teammate seals a guess of how the room will spend its points. The audience joins on their phones by QR code, gets 100 points, and bids lot by lot. The big screen calls *"Going once… going twice… SOLD!"*, then reveals the winning lot, who made each version, and how far the team's sealed guesses were from reality.

## The problem

AI makes campaigns faster and cheaper, but audiences often find AI ads soulless, and normal pre-tests miss it: Coca-Cola's AI holiday ads scored top marks in testing yet were mocked publicly. Teams also overrate their own gut. Marketers pick the better-selling ad only about **51%** of the time, no better than a coin flip (Hartnett et al., 2016). And **82%** of ad executives believe young consumers feel positive about AI ads, against **45%** of those consumers who actually do (IAB, 2026).

## Three theories, and how the app uses each

| Theory | What it says | How Going Once uses it |
|---|---|---|
| **Jagged frontier** (Dell'Acqua et al., 2023) | AI is excellent at some tasks and quietly bad at others, and the edge is hard to see in advance. | Versions are tagged AI / Hybrid / Human and tested side by side, blind. The reveal shows on which side of the frontier *this* brief fell, and the Auctioneer's notes say so explicitly. |
| **Rapid prototyping & testing with real users** | Put cheap prototypes in front of real people early and let behaviour, not opinion, decide. | A full test takes about 10 minutes in any room with a projector. No login, no app install, under 60 seconds of effort per audience member. Bidding a scarce budget (100 points across all lots) reveals preference better than a 1–5 rating. |
| **Confirmation bias** | We notice evidence that confirms what we already believe. | Teammates **seal** their estimates *before* the audience votes, so they can't be rationalised afterwards. The reveal opens each envelope, shows the error in points and stamps ✅ *Called it* or ❌ *Gut was wrong*. |

## How it works

1. **index.html**: start an auction or join with a code.
2. **Setup** (host.html): a random 4-letter room code is created and kept in the URL (`?room=CODE`), so a refresh resumes. Add a brand name and 2–4 lots: title, an image **or video** (upload or URL), optional ad text, and *who made it* (hidden from the audience).
3. **Sealed estimates**: the host screen shows a *team* QR code and the room code. Each teammate scans it, or enters the code on the main page (before the lobby opens, the code leads to the sealing screen), and on their own phone types their own name and splits 100 points across the lots (live counter, must equal 100). Envelopes appear on the host screen live, showing only the name; the host never types anyone's guess. Envelopes close when the lobby opens.
4. **Lobby**: lot order is shuffled, then a big QR code, the room code and a live count of bidders are shown.
5. **Catalogue**: every lot on the big screen and on phones.
6. **Each lot**: 20-second countdown, live points total, number of paddles bidding → *Going once… Going twice… SOLD!* → bids lock → *"Lot N SOLD for X points"*.
7. **Phones** (bid.html): optional nickname, Paddle #N, then +10 / −10 / All in chips. Each phone has 100 points in total across all lots. Every entry screen also offers **Start your own auction**, so one link works for everyone.
8. **Reveal**, one click per step: ranking bars → curtain lifts and cards flip to show the maker → envelopes open (estimate vs. actual, error, stamp) → three rule-based Auctioneer's notes → *New auction*.

**Scoring.** A teammate "called it" if the lot they gave the most points to was the room's winner. Error is the number of points they put in the wrong place: half the sum of |guess − actual share| across lots.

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
