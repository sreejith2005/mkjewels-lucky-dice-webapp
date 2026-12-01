# AGENTS.md: MK Jewels Lucky Double Dice

Instructions for AI coding agents and developers. Read this file before changing anything. Setup and operating steps for the client are in `README.md`.

## 1. Start here

**What it is:** a mobile-first campaign web app for MK Jewels (gold and diamond jewellery, since 1999, Mumbai | Ahmedabad). **It's live with real customers.**

1. A customer opens the site, or a friend's invite link (`?ref=CODE`), and **rolls two 3D gold dice up to 3 times straight away, with no form**. Their **best roll** gives them 20–40% off **making charges**.
2. **Avail this discount** opens the form. **The server creates the coupon and QR codes only after the form is submitted.** Each mobile number gets one coupon.
3. They use the coupon online (enquiry) or in a store (appointment). Each route has its own QR code.
4. Staff scan either QR in the staff portal (`/staff`). **The scan redeems the coupon straight away, once**, with no branch, form or check-in. The portal's **Customers** tab shows customer data, so staff don't need the Sheet.

| Part | Where it runs | How it goes live |
|---|---|---|
| Customer site and staff portal (Vite, vanilla JS, Three.js) | Vercel: https://mkjewels-lucky-dice-webapp.vercel.app | Automatically, when `main` is pushed |
| Backend (`backend/Code.gs`) | Google Apps Script, attached to the client's Google Sheet | **By hand, by the client.** Pushing to GitHub does not update it |
| Data | The Google Sheet | n/a |

**So the live site can be newer than the live backend.** The site must keep working with an older backend (see "Older backend" in section 6). To see which backend is live, open the web-app URL (`VITE_API_URL`) and check `version` and `mode`.

### Before you start: safety
- **The repository is public.** Never commit secrets, `.env`, PINs, customer data or personal contact details.
- **Never create test rolls, claims or redemptions on the live backend.** They add real rows, use up mobile numbers and use up coupons. Test with the emulator (section 7). Only make live requests that save nothing, such as the health check.
- **Never run or recommend `resetForLaunch()` now.** It would delete real customer data. It also restarts coupon numbers while `SECRET` stays the same, so an old QR code could match a new customer's coupon.
- **Never delete or change the Script Properties `SECRET` or `SEQ_*`.** That would break existing QR codes or create duplicate IDs.
- **Don't run a formatter on `index.html`.** The CSP allows its inline theme script by exact hash, so even a whitespace change inside that script fails the Vercel build. If the file has uncommitted formatting changes, keep them but don't commit them: commit only your own edits.

### Commands
```bash
npm install
npm run dev            # http://localhost:5173, preview mode (no backend needed, section 7)
npm test               # must pass: 355 backend checks + 32 checks at 20,000 participants + dice physics
npm run build          # production build in dist/ (needs VITE_API_URL in .env)
npm run preview:vercel # serve dist/ with the vercel.json headers (CSP, caching)

CODE_GS=path/to/old/Code.gs node tests/scale.test.mjs   # time another backend version
```

## 2. Rules you must never break
Tests cover many of these. Don't weaken a rule or its test to make a change pass.

1. **Only the server decides results.** `secureDie_()` uses a secure UUID with rejection sampling. The browser never chooses dice or discounts, and the server ignores any it sends.
2. **Discount table** (`CONFIG.OFFER_TABLE`): 2→20, 3→21, 4→23, 5→24, 6→25, 7→27, 8→29, 9→31, 10→33, 11→37, 12→40. Only a double six gives 40%. It applies to **making charges only**.
   - **A new table applies only to new rolls.** Saved rolls and issued coupons keep their discount. `claimReward` uses the discount saved with each roll and never recalculates it. The site must not check a saved roll against `OFFERS`.
   - If the table changes, update: `OFFER_TABLE` in `Code.gs`; `OFFERS`, the share text and `SHEETS.terms` in `src/main.js`; the headline and both descriptions in `index.html`; poster 3 (`public/brand/3`, which needs new artwork) and its `alt` in `src/slideshow.config.js`; `expected` and the range and top-discount checks in `tests/backend.test.mjs`; `README.md`; and this file. Add dropped percentages to `CONFIG.PAST_OFFERS`, so the Dashboard still counts older coupons.
3. **No coupon or QR without the form.** The server enforces this; hiding buttons is never the protection.
   - `guestRoll` saves the game's rolls in `Guest_Rolls` and returns only `rolls` and `roll` (the first one, for older pages), each with just `{dice, total, offer, jackpot}`, plus `existing`. It never returns a coupon code, token, session or ID.
   - `claimReward` checks the whole form, then issues the coupon under the lock for the **best saved roll** among those the customer threw.
   - Each device key gets **one game of up to 3 rolls** (`CONFIG.ROLLS_PER_GAME`; `mk_ldd_player` in `localStorage`; the server stores only its hash). **All its rolls are made and saved together** in `All_Rolls`, each with its discount (`3+4=27%, 6+5=37%, …`). Repeats return the same rolls, so retries never give extra rolls, and rolls 2 and 3 need no request. Knowing them early is no advantage, because every customer may use them all.
   - `claimReward` gets `rolls`, the number thrown (1 if missing or invalid, never more than were saved), and picks the best of those. If two are equal, the earlier one counts. So the coupon matches what the customer saw. **This count is the only thing about the result that the server accepts from the browser.** A coupon never changes after it's issued.
   - A single unclaimed roll from before this change (blank `All_Rolls`) keeps its discount and gets the missing rolls the next time `guestRoll` is called.
   - Each game gets one coupon. `Participants.Game_ID` = `Roll_ID` (the game's ID) is the source of truth. A retry with the same number returns the same coupon; another number gets `ROLL_USED`. In `Guest_Rolls`, the dice columns show the first roll until the claim, then the winning roll. `Rolls_Used` is how many were thrown.
   - Known limit: private mode or cleared data allows a new unclaimed game. Each number still gets only one coupon.
4. **Never offer a new game while one is unclaimed**, or people could keep rolling for 40%. The only extra rolls are the ones left in the current game. In that case, "Play with another number" continues the unclaimed game. **The form is never the first thing customers see:** it opens the dice if rolls are left, otherwise the result. It opens the form only from a result with no rolls left.
5. **One coupon per mobile number (country code + number) per campaign.** A number that already has a coupon gets `ALREADY_PLAYED`, and its coupon is never shown. A number that registered but never rolled can register or claim. Repeating `roll` in the same session returns the same result.
6. **One redemption per coupon**, across online and in-store. Customer, coupon, booking and redemption changes must be made inside `withLock_()`. Audit and error log rows may be written outside it.
7. **Only signed-in staff can redeem.** Opening a QR link (`resolve`) and `staffLookup` never change a coupon. In the staff portal:
   - **The camera runs only on the Scan tab.** Changing tabs stops it, even if it's still starting. The tabs are off while a coupon is being redeemed, so staff always see the result.
   - The camera stops after every scan and restarts only when staff ask. Otherwise it reads the same QR again and shows "Already used" right after a success.
   - Every redemption sends a random `scanId`, reused on retries until the server gives a final answer. `redeemCoupon_` returns the earlier redemption only if the coupon, `Scan_ID` and staff login all match.
   - If the server doesn't confirm, show "Not confirmed" with **Try again**.
   - A search never redeems by itself, because it can match the wrong customer. Staff must tap **Redeem coupon**.
8. **QR tokens** are the first 32 characters of `HMAC(SECRET, 'qr|KIND|coupon')`. The Sheet stores only their SHA-256 hashes. QR codes contain no personal data. The Store QR must still work after a booking is changed (same row, `Reschedule_Count` + 1).
9. **The dice must really land on the server's result.** Choose how the faces are labelled **before** the throw starts. Never snap or turn the dice after they land.
10. **Never show success before the server confirms it.** A saved reward may be shown while it's checked again, because the server confirmed it earlier.
11. **Referrals:** `ref` links a new customer to the person who invited them (`Referred_By_*`), unless it's their own number or an unknown code.
12. **No secrets in frontend code.** `SECRET` is created in Script Properties.

### Client decisions (don't undo without asking)
- **Customers get up to 3 rolls, and their best one counts.** They can stop and claim after any roll, which ends the game. The game also ends when nothing can beat their best roll (40%).
- **Play first, form later** is the default. Form-first must keep working as a fallback (section 6).
- **No Jiyo Saj Ke branding** in pages, the tray, coupons or public file names.
- **No "tap to enter" screen.** A slideshow of three posters replaced the home page film, so there's no film or film sound.
- **"Play with another number"** (`[data-another]`; keep this exact wording) must be visible **without scrolling** on every screen after the first roll, on phones and desktop, except the home page on upright phones, the dice screen before and during a roll, the form, and QR links opened on a device without a saved session. New visitors see only **Play now**.
  - **On the home page, it's a small button directly below View my reward**, including when there's also an unclaimed roll.
- **Home page on upright phones (under 560 px wide):** the first view shows **a large poster with the dice demo below it**. The headline and buttons are a short scroll below. The top of the headline (or the invite label) shows at the bottom of the first view, so people know to scroll. Don't shrink the poster to fit the buttons.
- **Home page everywhere else:** the slideshow, headline, dice demo and buttons must **fit on one screen without scrolling**. The dice go **below the slideshow on upright tablets**, and **beside it on wide screens** (desktop, laptops and sideways phones), so the tall posters stay large. This includes phones held sideways (740×360) and **laptops with 125–150% Windows scaling** (as small as 911×400 and 1093×490). On short, wide windows, the buttons sit beside the dice.
- Staff scans redeem straight away. **All staff share one login.**
- **Staff see customer data in the portal's Customers tab, not in the Sheet.** Every signed-in staff member can see all customers.
- The form has no terms or marketing checkboxes.

## 3. Project map

| Path | What it does |
|---|---|
| `backend/Code.gs` | **The only backend:** `VERSION`, `CONFIG`, sheet columns (`SHEETS`), API actions (`ACTIONS`), `setup()`, `resetForLaunch()` and the Dashboard. `doGet` is the health check: `{ok, service, version, mode, campaignActive, time}`. |
| `index.html`, `src/main.js` | Customer app. Each screen is a `<section data-view>`: `welcome`, `register`, `play` (`data-state`: `ready`, `rolling` or `won`), `online`, `store` and `message`. QR links use `?c=online` or `?c=store` with `&t=TOKEN`. |
| `staff.html`, `src/staff.js` | Staff portal at `/staff`: sign in, tabs, scan to redeem, search. The customer app never links to it. |
| `src/staff-customers.js` | The portal's Customers tab (see section 5). |
| `src/dice/stage.js` | Three.js dice: the shared core (`buildCore`, `preload`) and `DiceStage`. `showcase` mode is unused. |
| `src/dice/physics.js`, `physics.worker.js` | Plans throws with cannon-es, in a Web Worker. All the settings are in `TUNE`. |
| `src/dice/fallback.js` | Simple CSS dice for devices without WebGL 2. |
| `src/api.js`, `src/config.js` | `api(action, payload)`, URLs and `claimUrl()`. If there's a network error, `api` sends the request a second time, **even if the server already saved the first one**. New actions that change data must be safe to repeat. |
| `src/gas-shim.js` | Apps Script emulator. Runs `Code.gs` **unchanged** in tests and preview mode. |
| `src/preview-backend.js` | Preview mode: runs the backend in the browser, using `localStorage`. |
| `src/lib/` | `ui` (DOM helpers, calendar), `phone` (number rules), `qr`, `keepsakes` (coupon image), `audio`, `haptics`, `motion` (shake), `fx` (confetti), `errors` (error reports). |
| `src/styles/` | `base.css` (design tokens, shared parts), `app.css` (customer app, also loaded by the staff portal), `staff.css` (staff portal). **`staff.js` loads `app.css` too, so check for class name clashes.** Never style a plain `.show` class, because pop-up messages use it (`#toast.show`). It once turned every message into a huge black box. |
| `src/slideshow.config.js` | **Home slideshow: pictures, seconds per picture and transitions. Change timings only here.** |
| `src/lib/slideshow.js`, `slideshow-gl.js` | Home slideshow: loading, timing and controls, and its WebGL effects (one hand-written shader, no library). |
| `public/brand/` | Official logo (**never redraw or recolour the logo file**) and the slideshow pictures (named `1`, `2` and `3`, any image type). |
| `tests/` | `backend` (business rules), `scale` (20,000 participants) and `physics`. |
| `vercel.json`, `vite.config.js`, `dev/` | Security headers and caching, build checks, and a local server that uses the Vercel headers. |

### API actions
- **Customers:** `config`, `guestRoll`, `claimReward`, `register` and `roll` (form-first), `restore`, `resolve`, `submitOnline`, `availability`, `bookStore`, `cancelStore`, `referrer`, `logClientError`.
- **Staff:** `staffLogin`. The rest need `staffToken`:
  - `staffScan`: `{qr, scanId}`. Accepts only a QR token, redeems it, and returns only the name, last 4 mobile digits, discount, coupon code and time.
  - `staffLookup`: read-only search.
  - `staffCustomers`: `{q, filter, before}`. The read-only customer list: everyone in this campaign with a coupon, 30 at a time, newest coupon first. Returns `customers`, `total` (matches), `counts` (for each `CUSTOMER_FILTERS` group, ignoring the search) and `next` (send it back as `before`). Pages follow coupon codes, not row numbers, so new customers or a sorted Sheet can't repeat or skip anyone.
  - `staffCustomer`: `{couponCode}`. One customer (read-only), plus `rolls` (only the ones they threw), `enquiry`, `visits` and `redemption`. `rolls` is empty for form-first games, which aren't in `Guest_Rolls`.
  - Both add a row to `Audit_Log`, without the search text. **`customerRow_` must never include QR tokens, their hashes, sessions or referral codes.**
  - `staffRedeem`: redeems after a search.
  - `staffVisit` (and the invoice fields in `staffRedeem`) still work, but the portal doesn't use them.
- **Replies:** `{ok: true, ...}` or `{ok: false, error, code}`. Use `fail_(message, CODE)` for errors people will see. Show `error` and make decisions using `code`. The only exception is `Unknown action.`, which has no code and means the backend is older.

## 4. Changing the backend
- **Update `VERSION`** (`YYYY.MM.DD-n`) with every `Code.gs` change, and update the example in `README.md`.
- **Use plain Apps Script (V8), with no imports.** If you use an Apps Script feature `gas-shim.js` doesn't emulate, add it there too. Emulated:
  - Spreadsheet: `getActiveSpreadsheet`, `flush`, `getSheetByName`, `insertSheet`
  - Sheet: `getName`, `getLastRow`, `getLastColumn`, `getMaxRows`, `getMaxColumns`, `getRange`, `appendRow`, `clear`, `setFrozenRows`, `setColumnWidth`
  - Range: `getValue(s)`, `setValues`, `setFormula`, `clearContent`, `getRow`, `getColumn`, `getNumRows`, `getNumColumns`, basic formatting (does nothing), and `createTextFinder` with `matchCase`, `matchEntireCell`, `findAll` and `findNext` (like Sheets: ignores case and matches part of a cell by default)
  - `LockService`, `PropertiesService`, `CacheService` (`get`, `put`), `ContentService`
  - `Utilities`: `getUuid`, `computeDigest`, `computeHmacSha256Signature`, `base64EncodeWebSafe`, `base64DecodeWebSafe`, `newBlob`
- **Never read a whole data sheet during a request.** Use `findRows_`, `findBy_`, `participantById_`, `participantByCoupon_` or `inCampaign_`, which search one column and read only the matching rows. Use `readTable_()` only for the small `Staff` sheet and jobs run by hand. If you must scan (slot capacity, customer list), use `readColumns_()`, then `readRows_()` for the rows you need. Both combine nearby reads into one call.
- **Every Google call is slow.** Measured live: about 1.4 s without using the Sheet, and 2.5–4.4 s with 1–2 searches.
  - `onlineOf_` and `apptOf_` skip their search while the customer's row says `NOT_CLAIMED` or `NOT_BOOKED`. So **anything that adds an enquiry, booking or visit must also update that status**. Resubmitting an enquiry repairs a missed update.
  - QR lookups search Store tokens first. `secret_()` is read once per execution.
- **Locking:** check what you can **before** `withLock_()` so invalid requests fail fast. **Read and check again inside the lock** before writing. Build the rest of the reply after releasing the lock.
- **Safe retries:** if two writes must go together, a retry after only the first one was saved must finish the job without creating a duplicate. See `claimReward` and `redeemCoupon_`, and their tests.
- **Dates:** use IST through `istParts_()`, `todayStr_()` and `nowStr_()`. Don't use `Utilities.formatDate` or the computer's timezone.
- **Writing cells:** use `writeRow_()` or `appendRow_()`. They use `cell_()`, which stops Sheets converting phone numbers, IDs and dates. Clean free text with `cleanText_()`, and check choices with `oneOf_()` or `cleanList_()`.
- **New column:** add it to the **end** of its list in `SHEETS`. The live Sheet gets it automatically when that sheet is next used (`ensureHeaders_()`). If old preview data won't work with it, change the key in `preview-backend.js` (now `mk_preview_db_v2`).
- **New action:** add `actX_`, its `ACTIONS` entry and tests. Make sure the site still works if the live backend doesn't have it yet.
- **Staff sign-in limit:** 6 **failed** tries per Staff ID in each fixed 15-minute window. Successful sign-ins don't count, and they don't clear failed ones.
- **Error reports (`logClientError`):** limited to 5 per session or page every 10 minutes, and 300 in total. Messages are cut to 300 characters.
- **`resetForLaunch()`:** must refuse to run unless `CONFIRM_RESET` is `YES`, delete `CONFIRM_RESET` after every attempt that passes that check (even if it fails), and never touch `Staff` or `SECRET`. Tests check these protections. See the safety notes in section 1.

## 5. Changing the frontend

### Basics
- **Use vanilla JS modules**, with `$`, `$$` and `esc()` from `lib/ui.js`. **Always use `esc()` for server or user text added with `innerHTML`.**
- Wrap `localStorage` access in try/catch (like `store` in `main.js`). Browsers inside WhatsApp and Instagram may block it. Don't open popups when the page loads.
- To show or hide something, use the `hidden` attribute (`display: none !important`).
- Keep `DEFAULT_CONFIG` in `main.js` in step with `CONFIG`. The server's `config` reply replaces it.
- Keep `installErrorReporting` in `main.js` and `staff.js`. It's active only in production.
- Check phones first (360–430 px wide), then desktop (1024 px and up). Touch targets must be at least 42 px, and text in inputs 16 px. Respect `prefers-reduced-motion`.

### Look and feel
- **Quiet luxury:** serif headings, sentence-case buttons and short text. Avoid neon, casino styling, extra emoji, ornaments, numbered labels, animated backgrounds and lots of exclamation marks. Only the big discount number may use gradient text (`.gold-text` in the staff portal counts too).
- **Themes:** light (white and gold) is the default, and the choice is saved in `mk_theme`. Use the colour tokens in `base.css`. The 3D tray stays dark in both themes. The customer top bar shows "MK JEWELS" as text.
- Reuse the shared styles: `.btn-gold`, `.btn-ghost`, `.btn-quiet`, `.card`, `.field`, `.input`, `.chips`, `.cal`, `.eyebrow`, `.display` and `.gold-text`. Fonts come from `@fontsource`, not an outside website.
- **Don't use** `backdrop-filter`, `mix-blend-mode`, animated blur or endless decorative animation. The home dice demo and slideshow are the exceptions; loading indicators and the how-to-roll hints are also fine. Don't animate the size of the 3D area.
- **Sound and vibration:** create sounds in `audio.js` (no audio files), and play them only after a user action. Dice should make short, dry knocks, never bell-like ringing. Use only `haptic()` and `hapticPattern()` for vibration.

### Customer screens
- **Unclaimed game:** stored in `S.pending` (`mk_ldd_roll`, built by `makePending`), never in `S.result`. It holds the best roll so far, plus `thrown` (the rolls thrown), `of` (how many the game has, if known) and `sent`. **Only rolls already thrown go in it.** `S.guest` means the play screen is showing a guest game. There, use `reward()`, not `S.result`.
- **After a roll:** show the best discount so far, all the rolls (best one in gold), **Roll again (n left)**, **Avail this discount** and **Play with another number** (plus the link home and the terms). With no rolls left, Avail is the main button. The tray shows the latest dice, which may not be the best roll. Fun rolls appear after claiming. `scrollToReward()` keeps these buttons on screen, including when someone comes back. At heights up to 700 px, the buttons are more compact.
- **Rolling again:** use `rollsLeft()` to decide whether to offer it. `S.again` means the dice screen is ready for, or playing, the next roll. **Keep my X%** goes back without using a roll. If rolls are left, the form says so.
- **Once the form is sent, there are no more rolls** (`sent`), even after a refresh, unless the server clearly refuses it. If its reply is lost, the coupon may already exist, and another roll could show a better discount than the coupon has.
- **Number of rolls:** use `rollsPerGame()`. It's 1 until `config` sends `rollsPerGame`, so don't add it to `DEFAULT_CONFIG` or write "3 rolls" in the HTML. Otherwise, the site would promise 3 rolls on an older backend.
- **Coupon:** after the form, customers first see the discount and **Download my coupon**. Downloading saves `couponPng()` and then shows the coupon, claim options and sharing. `mk_ldd_revealed_<code>` remembers this. Returning customers see the coupon straight away.
- **Home buttons (`paintMyReward`):** the main button is **Continue: n rolls left** if an unclaimed game has rolls left (it opens the result, with Roll again and Avail), **Claim my X% off** if an unclaimed game has none left, **View my reward** if there's a coupon, or **Play now**. If there's both a coupon and an unclaimed roll, **View my reward** is the second button. **Play with another number** (`#btn-again`) is always the small last button, except for new visitors. A saved session counts as a coupon until the server says otherwise (`S.checked`), so slow or failed replies don't hide the buttons.
- **Play with another number (`playAgain`):** If a game is unclaimed, continue it (rule 4). Otherwise, download the current coupon if it hasn't been saved yet, because the next one replaces it on this device. Then start a new game. Positions:
  - After a roll: in `#claim-box`. Before the coupon is downloaded: in `#unlock`.
  - Reward page: by the dice and under the coupon on phones (`.only-phone`), or under the discount on desktop (`.only-desk`).
  - At the top of the claim pages, if the device has a session.
- **How to roll:** `#howto` opens before the first roll of each game. Its "Let's roll" button asks for motion access on iPhones.
- **Fun rolls** happen only on the device. They never call the server or change the reward. Play with another number is disabled during one.
- **Dice demo:** watch-only and silent, always labelled "Example roll", and never calls the server. It's a still image with reduced motion. Tapping it does the same as the main button.
- **Discount list:** with the headline on desktop, or closed below the first screen on phones.

### Staff portal: Customers tab
- **It's read-only.** Redeem coupons only from the Scan tab.
- **Customer details stay in memory,** never in browser storage. Signing out or losing access must remove them from the page (`clear()`). Late replies must never bring them back or replace a newer search (`run`).
- The list loads only when the tab is opened. It loads again after a redemption, or when the tab is reopened after 2 minutes. Opening a customer shows the list's details straight away, then loads the rest.
- **On the server, search, filter and load pages. Don't download every customer to the phone.** Don't add a download or export without asking the client, because all staff share one login.
- Only people who filled in the form are listed. Other players have no name or number, and unclaimed `Guest_Rolls` rows include people who never rolled.
- Staff can edit the Sheet by hand, so dates may be in any format. Use `day()` and `when()`, not `prettyDate()` alone, which fails on other formats.
- Class names start with `cu-`. It uses rows of cards on phones and table columns from 960 px.
- If `staffCustomers` is unknown (older backend), the tab says it needs the latest `Code.gs`. Scanning and search still work.

### Home slideshow
- **Pictures:** 3:4 posters with text near the edges, so **never crop them**. On upright phones, the dice demo gets 25% of the visible height (at least 130 px), and the poster gets the rest of the first view, up to the full width. If the poster reaches the full width, the demo gets the extra height. Both must be fully visible without scrolling, for every type of customer.
- **Timing:** `seconds` is how long a picture stays fully on screen (now 3, 3 and 5, for pictures 1, 2 and 3 in that order). **If pictures swap numbers, move each one's `alt`, `sparkles` and `enter` with it.** The `seconds` stay with the position. `TRANSITION_SECONDS` (1.6) is added between pictures. A picture stays until the next one has loaded, and any that fail to load are skipped.
- **Transitions:** each one takes its idea from the picture it introduces: `silk` (folds of cloth), `facets` (a cut diamond, opening from the picture's first sparkle) and `dust` (gold dust). Keep them gold and warm, never rainbow or neon. Between transitions, use only the slow zoom, one sweep of light and small glints, so the text stays easy to read and skin isn't washed out.
- **Fallback:** the `<img>`s under the canvas always crossfade. Customers see this with reduced motion, without WebGL, after a lost WebGL context, or on slow devices (two transitions in a row under 20 fps). Keep it working.
- **Controls:** a pause button (needed for accessibility), swipe, and press and hold to pause. **No progress bars (by request).** It stops when the customer leaves home or the tab is hidden. It has its own small WebGL context, created once per visit and separate from the dice.
- **To replace a picture:** delete the old file and add the new one with the same name (`1`, `2` or `3`) as a `.jpg`, `.jpeg`, `.png`, `.webp` or `.avif`, then push. `virtual:posters` (`vite.config.js`) finds it, and **the build fails if a poster is missing or has two files**. Use a 3:4 image, because other shapes are trimmed. If the content or layout changed, update its `alt` and `sparkles`. Any discounts shown must match `CONFIG.OFFER_TABLE`. The file names can stay the same, so don't give them a long cache. The large original files in `public/brand/` are git-ignored, so don't commit them.

### Home screen height
- **Use `--app-h`, not `100vh` or `100svh`,** for the home screen's height. `fitHome()` sets it to the height people can really see, because some phones and in-app browsers also count their own bars. It measures only at the top of the page, or when the screen is turned or resized.
- `html[data-short]` (visible height up to 640 px) makes the home screen more compact. Don't use a `max-height` media query for this, because it has the same problem.
- In tests, also make `visualViewport.height` smaller than the viewport, and check what pop-up messages look like.

### Keep it fast
These fixed long freezes and slow screens. Don't undo them.
- **The first screen never waits** for the 3D engine or the form's phone-number data (about 190 KB). `loadEngine()` and `formReady()` load them in the background. If the customer gets there first, Roll waits for the dice, and a submitted form waits for its data.
- **Use one shared 3D core per visit** (`buildCore()`): WebGL context, reflections, die faces, materials (which keep their shaders ready) and felt. `preload()` builds it in small steps. Each `DiceStage` adds only its own scene, and `dispose()` removes only that. **Never dispose shared materials or textures, or create a renderer for each screen.** Only one stage is active at a time, and its canvas moves between screens. After `webglcontextrestored`, the reflections are rebuilt.
- **Draw only when something changes:** call `wake()` after any visible change. When nothing is moving, the home demo stops drawing, and the dice screen draws its gold dust at up to 30 fps.
- **Slow devices:** `adaptQuality()` lowers only the resolution, hides the dust at the lowest level, and keeps that level for the visit. Don't switch lights or shadows on or off while running, because it rebuilds the shaders and freezes the page. Low-power devices skip the velvet sheen.
- **Textures:** die faces are 512 px. Make noise with `noiseTile`, not a loop over every pixel of a large image.
- **Early roll:** `fetchGuestRoll()` runs when the guest dice screen opens, so `Guest_Rolls` includes people who never roll. Put each roll in `S.pending` only when they throw it. **Never do this with `roll`**, because it issues a coupon.
- **Saved reward (`mk_ldd_reward`):** show the reward and its claim pages straight away, then check them with `restore` or `resolve`. Change it only with `updateReward()`. `restoreSession()` ignores late replies if the session or reward has changed. Otherwise, an old reply could replace a newer coupon.
- **Last comparison** (simulated slower phone and Google delays, old → new): opening the dice screen took 1.3 → 0.15 s, and Roll to result took 5.7 → 3.3 s.

### Dice
- **Physics:** the main settings are in `TUNE`, including gravity (−28). Dice rest on the felt, lift when held, and roll for about 2 seconds. Throws are planned again if the dice roll on the felt for less than `minRoll`, hop for more than `maxBounce`, take longer than `maxSeconds`, escape, land tilted or are still moving at the end. The last 5 attempts also allow short rolls (never under 0.8 s), extra hopping and long rolls, but not the other problems.
- **Throw:** `beginAwait('auto' | 'shake')`, then `throw(values, {velocity, power})`. The die on the left shows `values[0]`. The face labels are turned using a cube symmetry chosen before the throw, and the first 10 physics frames blend from the hand. Playback runs at 0.92× speed, then 0.72× for the last 0.6 s (1.6× throughout with reduced motion).
- **Faces:** `FACE_VALUES = [3,4,1,6,2,5]` for +x, −x, +y, −y, +z and −z. Opposite sides add up to 7. The "1" is a large black pip with the MK monogram.
- **Events:** `grab`, `pick`, `swipe`, `rattle`, `impact`, `throw` and `settled`. `main.js` uses them for sound, vibration and game actions.
- **Look:** lighting comes from `studioEnvironment()` and a shadow-casting spotlight. `NeutralToneMapping` keeps the gold looking gold. The plum velvet tray has a centred MK Jewels logo. Keep anti-aliasing on.

### Security headers and caching
- The CSP (`vercel.json`) allows scripts only from the site itself, plus the theme script's SHA-256 hash. If you change that script, the build fails and shows the new hash.
- If the browser needs to contact another website, add it to `connect-src`. The current list is `script.google.com`, `script.googleusercontent.com` and `api.postalpincode.in`. Workers can use `'self'` and `blob:`. Only this site can use the camera and motion sensors.
- `/assets/*` is cached for a year. The HTML pages use `no-cache`.

## 6. Play-first, form-first and older backends
- **Play-first (default):** `guestRoll`, then `claimReward`. **Form-first:** `register`, then `roll`. **Both must keep working**, with 3 rolls. In form-first, `roll` issues the coupon for the best roll and returns `rolls` with that first reply only. The site throws them in turn (`S.series`), then shows the coupon.
- **To switch to form-first:** set the Script Property `FORM_FIRST` to `YES`. **To go back:** delete it. Either change works straight away, without a new deployment. Check it using `mode` in the health check. **These aren't release steps. Don't put them next to release instructions,** because they've been mixed up before.
- In form-first mode, `config.playFirst` is false and `guestRoll` refuses **new** rolls with `FORM_FIRST`. Existing unclaimed rolls can still be claimed.
- If someone registered but never rolled, continue with `roll` **only** in form-first mode (or on an older backend without `playFirst`). In play-first mode, start a guest game so the form always comes after the roll.
- **Older backend:** if `config` has no `rollsPerGame`, or the reply has no `rolls`, the game has one roll. The customer site uses form-first if `config` has no `playFirst` or `guestRoll` is unknown. If `staffScan` is unknown, the staff portal uses `staffLookup` and then `staffRedeem`. If `staffCustomers` is unknown, only the Customers tab stops working.
- The Git tag `form-first-2026.11.30` (`262c57b`) is the last version before play-first. **Use the switch rather than restoring that version:** its backend can't claim play-first rolls.

## 7. Testing
**Preview mode** (no `VITE_API_URL`) runs the real `Code.gs` in the browser.
- Demo staff logins (preview only): `ADMIN01 / 246810`, `STORE01 / 135790` and `ONLINE01 / 112233`.
- To clear preview data, run `localStorage.clear()` and reload the page.
- Never release a build without `VITE_API_URL`. Vercel production builds fail without it.

**There are no browser tests in this repository.** For changes people will see, use a browser automation tool such as Playwright:
- **Don't contact the real backend.** Intercept `https://script.google.com/**` and answer with `createGasRuntime(source).handleRequest_()` from `src/gas-shim.js`. For the form, intercept `https://api.postalpincode.in/**` too.
- Test the production build with `npm run preview:vercel`, so the security headers apply. For local builds, use a placeholder `VITE_API_URL`, such as `https://script.google.com/macros/s/LOCAL/exec`. Check for console errors and CSP violations.
- On the home page, test every state (new visitor, coupon, unclaimed roll, or both) at every size listed in section 2, and make sure the **last button** is on screen. On upright phones (at least 360×560), check instead that the whole poster and dice demo are in the first view, and that the last button can be reached by scrolling.
- Test phone and desktop sizes, slow replies (1.5–4 s), and **lost replies where the server has already saved the data**.
- Playwright's page checks can count as a user action, so they can make sound tests pass when they shouldn't. Use real input before any page checks.
- **Look at the screenshots.** For dice changes, also throw several known results and check the top faces. `npm test` checks the physics, not how the dice look.

## 8. Finishing a change
1. Make sure `npm test` and `npm run build` pass, with no unexpected large files (`three` is about 125 KB compressed).
2. Check the affected screens on phone and desktop sizes (section 7).
3. If behaviour, setup or a rule changed, update `README.md` and this file. Update the test counts too.
4. Commit only the changes for this task. **The client wants each requested change pushed to `main`**, which releases the site.
5. Check the **live** site. The page and its current script files should contain the change. A successful push doesn't prove that it's live. Also check the live backend's `version` and `mode`.
6. **If the live backend is older than `Code.gs`, tell the client clearly what won't work yet,** then give them these steps:
   1. In the Google Sheet, open **Extensions → Apps Script**. Replace all the code with `backend/Code.gs` and save. Keep any live `CONFIG` edits, unless this release changes that setting.
   2. Go to **Deploy → Manage deployments → Edit → New version → Deploy**. This keeps the same URL. Saving alone doesn't make it live, and **New deployment** creates a different URL.
   3. Open the health check and make sure it shows the new `version` and the expected `mode`.
   4. If the Dashboard changed, run `setup` once. It doesn't delete customer data.
7. Use simple language with the client: what changed, what they need to do, how to check it, and what wasn't tested. If they can't see a change, **check every state a customer could be in, at scaled laptop sizes too, on the live site** before blaming their browser cache.

## 9. Waiting on the client (ask before building)
- Final Terms & Conditions. `SHEETS.terms` is only a draft. Suggest saying that earlier rolls and coupons keep their original discount.
- OTP checks for mobile numbers (provider not chosen). To limit repeat rolls, the OTP must come **before** the roll, not only at the form.
- WhatsApp message templates, and CRM or Jewel OS sync.
- Real store hours and appointment limits.
