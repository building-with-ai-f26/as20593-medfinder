# Security review

MedFinder is an AI app with no sign-in. Saved prescriptions, orders, and ratings are still kept in the browser. The repo now also has a database schema for those text fields. No Supabase project exists yet, so the live site does not save rows on a server. Prescription photos and PDFs are not stored.

Checked on November 22, 2026, from this branch, before any Render or Supabase account was connected.

## What was checked

- The repo and the live GitHub Pages site were searched for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj_`, and `sk_live_`.
- `POST /extract` was called 30 times in a row from one visitor.
- `GET /.env` and `GET /prototype/../.env` were requested from the local server.
- A blocked drug was sent to `POST /listings`.
- A file body was sent to `POST /records`.
- `migrations/001_clinic.sql` was read for row security and for grants to the public `anon` role.
- `npm audit --audit-level=high` was run. The app has no third-party packages.
- PostHog's `phc_` key is public on purpose and was not treated as a secret.

## What the checks found

- No secret prefix appeared in the repo or in the live pages, which were then at the old personal repository. The site has since moved to `https://building-with-ai-f26.github.io/as20593-medfinder/` and `https://building-with-ai-f26.github.io/as20593-medfinder/prototype/`. The re-check of those links is below. The OpenRouter key is read from the server environment.
- The first 20 calls to `/extract` reached the reader. Calls 21 through 30 returned HTTP 429 with "Too many requests. Wait and try again." The limit is 20 requests per visitor each 10 minutes, shared by `/extract`, `/listings`, and `/records`.
- `GET /.env` and the path that climbs out of `prototype/` both returned 404. The body did not contain the OpenRouter key name.
- `Adderall` on `/listings` returned `blocked` and the model function was not called.
- `/records` stored a confirmed medicine name and rejected a body that included file bytes. Nothing in the schema is a file column.
- The migration enables row security on every saved table and revokes all grants from `anon` and `authenticated`. It creates no allow policy. The service role stays on the server. A failed database write does not return the key.
- `npm audit` reported 0 vulnerabilities.

## Five attacks

1. **Read the environment file through the site.** `GET /.env` and `GET /prototype/../.env` on the local server. Both came back 404, and the response did not contain a key.
2. **Send something that is not a prescription, and send a file to the database.** The reader returned `unreadable` and an empty medicine list. `POST /records` with `dataBase64` returned 400 and `files_not_stored`. The saved list stayed at one text record. A separate check still rejects an upload over the body limit with `file_too_large`.
3. **Ask the paid lookup for a blocked drug.** `POST /listings` for Adderall returned `blocked`. The injected model function was called zero times.
4. **Call the AI route 30 times.** Twenty calls were accepted. The next ten returned 429. The reader ran 20 times, not 30.
5. **Insert and delete with the public database key.** This was not run against a live database. There is no Supabase project and no public key to paste into the browser console. The committed SQL is what would reject that client: row security is on, and `anon` has no grants and no policy. Creating the project and running this console test is waiting on approval.

## What was fixed in this change

- Paid and database routes now return 429 before a visitor reaches 30 calls.
- The static server already hid dotfiles. The check above confirms `.env` is not readable.
- Confirmed text can be stored later, and file bytes are refused.
- The production migrate command refuses to change the production database.
- The server listens on `0.0.0.0` only when Render starts it. Local development stays on `127.0.0.1`.

## Chat intake (added November 27, 2026)

- `POST /chat` calls the model from the server only, with the same `OPENROUTER_API_KEY`. The key never reaches the page.
- The route has its own limit: 60 requests per visitor in 10 minutes. It does not use up the shared limit of 20.
- The model's JSON is checked in `lib/chat.js` before the page uses it. Unknown keys are dropped. A detail must appear in the patient's own messages, and assistant or system messages cannot supply one. The page cannot send a system message. History is trimmed to the last 12 messages of 600 characters each.
- A reply that mentions a price, a seller, a link, a match, advice, or a strength the app does not have is replaced with a fixed question. Medical advice questions get a fixed refusal, and common phrasings never reach the model.
- Checked with `node --test` (fake model) and a live run on November 27: a bad model id and a missing key both returned a message, not a crash.

## Public page calling the hosted server (added November 27, 2026)

- The GitHub Pages copy sends its requests to the Render service. The key stays on that server, and `GET /health` reports only whether it is set.
- The server answers browser requests (CORS) only from `https://building-with-ai-f26.github.io` and `ALLOWED_ORIGINS`. A request from another origin gets 403 on preflight and no `Access-Control-Allow-Origin` header. Static files get no cross-origin header. CORS does not stop scripts that are not browsers, so the per-visitor limits and the OpenRouter spending cap remain the guards on cost.
- A public page ignores `?api=`, so a shared link cannot redirect a prescription upload to another server. Only a page on this computer accepts it, and only for an address on this computer.
- Open: the per-visitor limit keys on the first `X-Forwarded-For` address. Behind Render's proxy, a client that sends its own header may be able to change that key. The $10 monthly cap on the production OpenRouter key (set December 6, 2026) limits what such a client can spend.

## Analytics without prescription details (added November 28, 2026)

- Session replay is disabled on both app copies and the product page (pull request #7, merged unchanged). Replay masked typed input but not the chat bubbles, which show the medicine and dose.
- PostHog click tracking stays on with `mask_all_text` and `mask_all_element_attributes`, so a click is counted without the button's text or the link it points to. Before this, tapping the "Lipitor 20 mg" example sent that text.
- The app's own events pass through `track()` in `prototype/chat-ui.js`, which keeps only `status`, `intent`, `reply_source`, `type`, `count`, `seller_id`, `assigned`, and `stars`. The medicine name, dose, RxCUI, chat text, and file name are never sent. `tests/analytics-privacy.test.js` fails if replay is turned back on or an event adds another field.
- Checked on November 28 in headless Chrome with the real PostHog library and a normal browser user agent (PostHog drops events from "HeadlessChrome"). A fake chat, search, save, example tap, and upload of the fake `rx1_simple.png` produced 25 events. None contained the medicine, dose, file name, price, or pharmacy link, and no replay was uploaded. Event uploads were blocked during the check, so it added nothing to the PostHog project.
- Testing uses fake, AI-generated prescriptions only. No real prescription has been entered.

## Re-check on the course links (December 6, 2026)

- The repository is `https://github.com/building-with-ai-f26/as20593-medfinder`. The product page is `https://building-with-ai-f26.github.io/as20593-medfinder/`, and the app is `https://building-with-ai-f26.github.io/as20593-medfinder/prototype/`.
- The live product page, the app page, `prototype/config.js`, and `prototype/chat-ui.js` were downloaded and searched for `sb_secret_`, `service_role`, `sk-or-`, `sk-ant-`, `sk-proj_`, and `sk_live_`. None appeared.
- The Render service at `https://as20593-medfinder.onrender.com/health` returned `ready: true` and the deployed commit. It reports whether the key is set, not the key itself.
- **OpenRouter spending cap:** every OpenRouter key on the account has a hard limit of $10 a month. That includes the production key in Render and the development key in the local `.env`. OpenRouter refuses calls past that amount, and the limit resets on the first of each month. The limits were set in the OpenRouter dashboard on December 6, 2026. For the development key, OpenRouter's key endpoint (`GET /api/v1/key`) returned `limit: 10` and `limit_reset: monthly`, with the next reset on January 1, 2027. The production key's value lives only in Render and was not read here. Its limit was checked in the dashboard. At about $0.007 per user run, the cap allows roughly 1,400 runs a month on each key.

## Still open

- The public-key insert and delete has not been tried on a real database. Do that after the development project exists, and only against development.
- Render is connected. The public page calls `server.js` on Render, which applies the per-visitor limits. The 30-call test above was run on the local server, not against Render. Supabase is not connected, so saved records stay in the browser.
- The in-memory limit clears when the process restarts, and it is not shared by more than one instance.
- Supabase's free plan has no automatic backup. A manual export of production is required before the first production migration. That export has not been made, because production does not exist yet.
- No file bucket exists. If one is added later, it stays private and files are shared with expiring links.

## Launch checks (Build 5, December 6, 2026)

- **Git history:** all 48 commits on every branch were searched for OpenRouter, Supabase, Anthropic, OpenAI, Stripe, and JWT key patterns. The six matches are placeholders and test strings (`sk-or-v1-replace-with-your-key` in `.env.example`, and `sb_secret_test` and similar in tests). `.env` has never been committed, and Git ignores it.
- **Runtime logs:** the server writes one line per API call, such as `[request] POST /listings 200 6682ms`. It never writes the request body, the query string, or the visitor's address. `tests/public-server.test.js` fails if a log line contains the medicine, the query, or the address. Model output is logged only when `MEDFINDER_DEBUG_LISTINGS=1`. That variable is not set in Render's environment, checked December 6.
- **Rollback:** Render's one-click Rollback failed in the drill. Deploying the last good commit by its hash restored it in under one minute. A deploy of this app takes about 22 seconds.
