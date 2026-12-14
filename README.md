# Travel Journal

A mobile-first travel companion. GitHub Pages serves the public TypeScript app shell. The Cloudflare Worker serves the itinerary only after sign-in and keeps trip data and shared edits in a private D1 database. The Python and SQLite server is also available for local use.

## Run locally

Use Node.js and npm to build the frontend, and Python 3.10+ to serve it.

```sh
npm ci
npm run typecheck
npm run build
python3 scripts/validate.py --data-dir examples/trips
python3 scripts/test_store.py
python3 scripts/serve.py --data-dir examples/trips --database /tmp/travel-example.sqlite3
```

Open http://127.0.0.1:3000. The example uses fictional data. For your own trips, use the existing schema and put the catalog and trip JSON files in `var/trips/`, or set `TRAVEL_DATA_DIR` to a private directory outside `site/`. Run the validator against that directory, and start the server without `--data-dir examples/trips`. Set `TRAVEL_DB` to a separate persistent, private file. Run the development server on loopback unless an authenticated preview proxy is in front of it.

## Free deployment with Cloudflare Workers and D1

Use the Cloudflare Free plans and keep GitHub Pages as the frontend. Enable your Cloudflare account's `workers.dev` subdomain. For a typical two-person itinerary, the daily quotas have ample headroom. D1 Free has daily read/write quotas and a total storage limit. Keep an occasional private export and check current limits if usage grows.

1. Authenticate Wrangler on your machine, create the database, and fill in its ID in `wrangler.jsonc`. A database ID is deployment configuration. Keep credentials, trips, and backup files outside Git.
   ```sh
   npm exec -- wrangler login
   npm exec -- wrangler d1 create travel-journal
   ```
2. Apply the schema and import the real trip from private storage. Replace the example directory with the private location of `trips.json` and the trip JSON files. To migrate existing shared edits, append `--edits /path/to/private-sqlite-backup` to the prepare command. It reads only from the backup, and importing again preserves edits already in D1.
   ```sh
   npm exec -- wrangler d1 migrations apply travel-journal --remote
   python3 scripts/prepare_worker.py seed --data-dir /path/to/private-trips
   npm exec -- wrangler d1 execute travel-journal --remote --file var/cloudflare/seed.sql
   ```
3. Generate two independent random passcodes, deploy the Worker, and upload the hashed credentials as a Cloudflare secret. Change the two example usernames as desired. The generated `logins.json` is the only plaintext credential copy. Share each passcode privately with its traveler. Keep the file in private storage, and upload only `accounts.json` as the Worker secret. If credentials are missing, the API stays locked.
   ```sh
   python3 scripts/prepare_worker.py accounts traveler-one traveler-two
   npm exec -- wrangler deploy
   npm exec -- wrangler secret put TRAVEL_ACCOUNTS < var/cloudflare/accounts.json
   ```
4. Confirm the Worker URL responds at `/healthz` and an anonymous request to `/api/catalog` returns 401. Use a separate browser profile to verify each account. In GitHub Actions, run **Deploy app shell to GitHub Pages** with the Worker HTTPS origin as the `api_origin` input, or set the `TRAVEL_API_ORIGIN` repository variable and leave the input blank. The default allowed frontend origin is `https://jxiao.github.io`. If using a custom Pages domain, update `TRAVEL_FRONTEND_ORIGIN` in `wrangler.jsonc` before deploying. Use just the origin, without the repository path.
5. For a backup, export D1 with `npm exec -- wrangler d1 export travel-journal --remote --output /path/to/private-backup.sql`. Keep the export private. Display metadata and bookings by editing your private seed files and re-importing them. Shared moves, additions, and visited flags are separate from the seed data.

[Workers limits](https://developers.cloudflare.com/workers/platform/limits/) · [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) · [D1 recovery](https://developers.cloudflare.com/d1/reference/time-travel/)

### Optional web passkeys

The Worker enables passkeys only when `TRAVEL_PASSKEYS` equals `"1"`. Password sign-in remains available. The frontend uses the native WebAuthn JSON APIs when available. The browser or OS chooses the verification method. The offline copy still uses its own passphrase.

For an existing installation:

1. Review and merge the app changes. Use Node 24 and run `npm ci && npm run typecheck && npm run build`. To run the local virtual-authenticator check, install Python Playwright and Chromium, then run `python3 scripts/test_passkeys.py`.
2. Verify that your deployment configuration uses the existing private database ID and the exact trusted HTTPS Pages origin in `TRAVEL_FRONTEND_ORIGIN`. Its hostname is the relying-party ID. All pages under that origin share the browser security boundary. Keep this hostname stable once travelers enroll.
3. Run **Deploy app shell to GitHub Pages** with the existing Worker HTTPS origin. The pasted recommendation form works with the existing Worker. To stage passkeys, use a separate Worker, D1 database and HTTPS frontend with fictional data. Apply the migrations there and test enrollment, sign-in and removal for both accounts on the intended devices.
4. For an approved production rollout, export the existing database to private storage and review the pending migrations. Run `npm exec -- wrangler d1 migrations apply travel-journal --remote` using the verified deployment configuration. Deploy with `npm exec -- wrangler deploy` and the flag unset. Confirm password sign-in and anonymous 401s on the private API. Then add `"TRAVEL_PASSKEYS": "1"` to that configuration's `vars` and redeploy. Keep existing Worker secrets and bindings.
5. Each traveler signs in, opens **Passkeys** and chooses **Add a passkey** within five minutes. The same screen lists and removes their keys. Rotating a traveler's password digest invalidates their sessions and passkey ownership binding. Sign in with the replacement password to enroll again.
6. To roll back, set `TRAVEL_PASSKEYS` to `"0"` and redeploy. The two additive tables can stay in place. Existing sessions expire normally and travelers can sign in with their existing passwords.

## Optional self-hosted API

Use a fresh public repo created from a clean source export. Keep any existing repository that ever tracked real itinerary data private. Deleting files in a newer commit leaves earlier commits readable.

1. On an HTTPS-capable host, provision private persistent storage for the trip JSON files and SQLite. Run `python3 scripts/serve.py --bind 127.0.0.1` with `TRAVEL_DATA_DIR`, `TRAVEL_DB`, and `TRAVEL_FRONTEND_ORIGIN` set. Set the frontend origin to the exact Pages origin, such as `https://travel.example.com` or `https://account.github.io`, without a path or trailing slash. Prefer a dedicated origin if unrelated sites share the GitHub Pages origin.
2. Run Caddy 2.8+ with [deploy/Caddyfile](deploy/Caddyfile). Set `TRAVEL_HOST` to the private API hostname and pass the same `TRAVEL_FRONTEND_ORIGIN` to Caddy. The upstream defaults to loopback port 3000. Set `TRAVEL_USER_ONE`, `TRAVEL_USER_TWO`, `TRAVEL_HASH_ONE`, and `TRAVEL_HASH_TWO` using the host's secret settings. Generate independent bcrypt hashes with the interactive `caddy hash-password` command. Expose Caddy over HTTPS and keep the Python listener on loopback.
3. Confirm unauthenticated GETs for `/api/catalog`, `/api/trip/<id>`, and `/api/plan/<id>` return 401. Then sign in through both accounts and confirm shared changes. The CORS preflight returns no trip data. Authentication applies to the actual API requests.
4. In the new public repo, select **GitHub Actions** under **Settings → Pages**. Add the Actions repository variable `TRAVEL_API_ORIGIN` with the backend HTTPS origin, such as `https://travel-api.example.com`. Run **Deploy app shell to GitHub Pages**. The workflow packages an explicit list of browser assets and the API origin. It includes zero itinerary files, databases, password hashes or account credentials.
5. Send each traveler the Pages URL and their own API credentials through a secure channel. The browser keeps a short-lived session token for the tab, so refreshing keeps the traveler signed in for up to 12 hours. Signing out revokes it. Neither traveler needs a GitHub account.

The API URL is public configuration. The API sends private results with `Cache-Control: private, no-store` and permits browser access from the configured frontend origin. The credentials, trip data, and database belong only on the API host. Avoid placing a GitHub Pages site's source or output directory next to sensitive files.

To inspect the Pages artifact locally, run `python3 scripts/build_pages.py --api-origin https://travel-api.example.com` after building. It writes to a new directory at `dist/pages/`. The public build displays a sign-in screen.

## Optional paid API deployment on Render

The [Render Blueprint](render.yaml) creates a Docker web service on Starter with a 1 GB persistent disk for SQLite. Render provides the public HTTPS address. Caddy runs inside the container and requires authentication for the app and API. The unauthenticated `/healthz` reports only service health.

1. Connect this public repo in Render and create a Blueprint from `render.yaml`. Review the plan before provisioning.
2. Set `TRAVEL_FRONTEND_ORIGIN` to `https://jxiao.github.io` for the default GitHub Pages address. Set the two usernames and bcrypt password hashes in the prompted variables. Use `caddy hash-password` interactively to generate each hash.
3. In the Render service, add the private `trips.json` and the matching trip files under **Environment → Secret Files**. Upload only to the private API service. The service validates those files at startup, so an initial deploy may fail until the files are present. If migrating existing edits, restore a SQLite backup on the persistent disk at `/var/data/travel.sqlite3`.
4. Verify that `/healthz` returns 200 and anonymous requests to `/api/catalog` return 401. Set GitHub's `TRAVEL_API_ORIGIN` Actions variable to the actual Render HTTPS origin, without a trailing slash, and run the Pages workflow.

## Maintain a trip

- Add a trip to the private catalog at `trips.json` and create the matching JSON file. Use [the fictional examples](examples/trips/) as a starting point and retain stable IDs so existing edits continue to work.
- Use **Add a stop** from an itinerary day to add something on the spot. Use **Explore → Save an idea** to keep a place or activity without choosing a date. Both travelers can edit it. Use **Add to a day**, **Move**, or **Take off this day** as plans change. The API protects fixed bookings and rejects duplicate additions.
- Use **Find food** from a Japan itinerary day to view its area on Tabelog. Ratings come from Tabelog's live listings. You can save a restaurant name and listing link as an idea.
- Use **Trip → Planning checklist** to complete or reopen shared tasks, and **Change plan** on a flexible stop to make it optional or flag it as a priority. **Review this day** shows the resulting schedule and, when the stops have known coordinates, can suggest a shorter order to compare in Maps.
- Update the private seed files for booking details, checklist items and references. Validate the files and back up the seed directory and SQLite database separately.
- For a large trip that exceeds D1’s SQL statement limit, use `prepare_worker.py seed --data-dir /path/to/private-trips --d1-query TRIP_ID`. The resulting private `var/cloudflare/seed-request.json` is a bound request for the authenticated D1 query API. It updates that trip document and leaves the catalog and shared edits in place.
- Open **Trip → Offline access** on the hosted app to save a read-only copy, including saved places and bookings. It stays on the device, encrypted with the offline passphrase you set. Replace it after itinerary changes. Online directions and shared edits need a connection. Use **Print itinerary** for a paper or PDF copy.
- On iPhone, open the trip in Safari and choose **Share → Add to Home Screen**. Open Travel Journal from the icon before signing in and saving the offline copy, so the installed app has its own saved copy.

### Enable trip chat

On the Cloudflare Worker, store `OPENAI_API_KEY` as a Worker secret with `wrangler secret put OPENAI_API_KEY --name travel-journal-api`. OpenAI API usage is billed to the key's project. The optional `TRAVEL_OPENAI_MODEL` variable overrides the default `gpt-5-mini`. The **Ask** button opens trip chat over the current page and uses the Responses API with web search. The request omits booking codes, prices, and traveler names from the app-supplied context. The app shows a proposed edit before the traveler applies it. The local Python backend leaves chat disabled.

## Optional maps

Directions links work without a Google Maps key. For live pins, set `TRAVEL_MAPS_BROWSER_KEY` and `TRAVEL_MAPS_MAP_ID` on the API host. Enable Maps JavaScript and Geocoding in the Google Cloud project and restrict the browser key to your Pages origin and enabled APIs. The browser key is visible to authenticated clients and must have referrer and API restrictions. The app loads Google Maps on demand, limits geocoding to 12 entries per view, and holds results in tab memory.

See [Maps usage and billing](https://developers.google.com/maps/documentation/javascript/usage-and-billing) and [Maps API security guidance](https://developers.google.com/maps/api-security-best-practices).

### Feedback and updates

On the hosted app, use **More → Suggest a change** on a stop, or **Trip → More → Send app feedback**. Sending saves the note privately for the signed-in traveler on that trip. **Your feedback** shows the most recent 100 submissions. The composer stores the typed note and optional stop ID. It does not capture the screen.

**Trip → Updates** shows approaching dated checklist deadlines, structured booking openings, and changes to a stop’s day, period or status observed while refreshing the shared plan. A stop can supply a human-readable `whenToBook` and a `bookingOpens` object with `date`, `time` and IANA `zone`. Dismiss and mute preferences last through reloads of the signed-in tab.

Device push has a separate, default-off rollout described below.

### Staging device notifications

Enrollment and delivery are independent, default-off Worker gates. With both off, no device receives notifications. Existing subscriptions can be revoked through the signed-in device endpoint. Keep the public key configured during a rollback so previously enrolled users retain the disable control.

1. In a separate HTTPS staging frontend, Worker and D1, use two fictional traveler accounts and apply the migrations there. Generate a dedicated P-256 VAPID key pair offline. Set the base64url uncompressed public point as `PUSH_PUBLIC_KEY`, the private JWK as a Worker secret `PUSH_PRIVATE_JWK`, and a monitored mailto URI as `PUSH_CONTACT`. Keep private keys and subscription endpoints outside Git and logs.
2. Set `PUSH_ENROLL=1` in staging. From **Trip → Updates**, explicitly enroll a test device. One browser subscription belongs to one traveler and trip at a time. Disable before switching trips. Consent expires after at most 180 days. Device quiet hours run from 21:00 to 08:00 in the zone recorded at enrollment. Mute suspends delivery and Disable revokes the server record.
3. Run `node scripts/test_device_push.mjs` for the network-free queue and service-worker checks. For an explicitly authorized staging delivery test only, set `PUSH_DELIVER=1` and configure a staging Cron Trigger, e.g. every 15 minutes. Delivery uses RFC 8030 payload-free push and ES256 VAPID. The service worker always displays generic text. A missed or unavailable device can miss a notification (TTL zero). Quiet hours and current state are checked before sending. Only explicit 429/503 responses are retried, with an hour between attempts and at most three attempts. HTTP 404/410 retires the subscription.
4. On a physical iPhone, install from Safari to Home Screen, sign in, tap Enable, then test the permission prompt, locked-screen notification, tap-through, denied permission, quiet hours, mute and unsubscribe. The sender accepts only Apple Web Push endpoints, including for desktop Safari. Keep production enrollment, delivery and cron off pending this test and a rollout decision. Roll back delivery first by disabling its gate and cron.

### Single-traveler push rollout

Use the existing Worker and D1. Configure the VAPID pair and monitored operator contact above. Set private Worker binding `PUSH_PILOT_USER` to the exact existing account username. The Worker resolves it against the configured account and checks the signed-in session. This enables voluntary enrollment and manual tests for that traveler. Keep the general enrollment and delivery flags off. For automatic alerts to explicitly enrolled pilot devices, set `PUSH_PILOT_DELIVER=1` and enable the scheduled handler. Disable that flag to stop automatic delivery. Unset the pilot user to stop pilot enrollment and tests. Enrolled devices retain access to Disable.

In the installed app, open **Trip → Updates → Enable on this device**, allow notifications and select **Send test notification**. Lock the device during the five-second window. Tests are limited to one per minute per traveler and may be sent outside quiet hours by explicit request. The acceptance message confirms the provider accepted the request. Verify delivery on the device and tap the generic Travel Journal notice to reopen Updates. A test does not enable the scheduler.

### Signed-in Apple device enrollment

Set `PUSH_ENROLL=1` for voluntary enrollment and tests by existing signed-in travelers. Set `PUSH_DELIVER=1` for scheduled delivery to these subscriptions. The existing pilot keeps its separate consent and delivery gate. Older general subscriptions require a fresh opt-in. With both general gates unset, enrollment and delivery stay pilot-only. Every send restricts the provider to Apple.

### Live Activities decision

A narrow candidate is a countdown for one selected train until departure. It requires a signed iOS host and WidgetKit extension using ActivityKit, separate from the PWA. On a Mac with Xcode and an authorized development team, create a staging-only target, supply a fictional departure and timezone, start it from a user tap, render Lock Screen/compact/expanded views, and end it at departure or cancellation. Verify stale data, device lock, accessibility, and manual dismissal on a supported physical iPhone before considering distribution.

### Private restaurant score notes

In the existing private trip data workflow, set a restaurant place’s optional `tabelog.url` to its exact branch listing. To add or refresh a permitted personal score note, set `tabelog.snapshot` with the listing’s eight-digit `listingId` (string), `score` (number from 1 to 5) and `checkedOn` (YYYY-MM-DD). Remove the snapshot to keep just the link. Run the normal trip validator before applying the private edit. The itinerary displays the check date and links to Tabelog for current information. The app makes no ratings-feed requests.
