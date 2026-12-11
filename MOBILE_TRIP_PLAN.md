# Mobile trip update

Started December 11, 2026 from `8a01966`, the GitHub Pages production revision at the start of this work.

## Scope and checkpoints

- [x] Audit the current app on a phone-sized viewport. At 390px and 320px the core layout fit, but the day controls and timeline links needed larger tap targets, the library had no shortlist, and updates were announced only to assistive technology. A fresh load always needed the API.
- [x] Build the phone improvements. Keep the shared web app and support iPhone Home Screen installation. Add a recommendation filter and day links, address copying and Apple Maps, bottom-aligned editing dialogs, visible save feedback, and an opt-in encrypted offline copy with read-only access. Retain the desktop layout and shared edit API.
- [x] Build and run the existing checks. Test the flows in an iPhone-sized Chromium profile and check the 320px and desktop layouts. Verify offline reload, passphrase unlock, and sign-out clearing the local copy. A physical iPhone is outside the test environment.
- [x] Apply the four verified recommendations to the private backend. The two Tokyo bars and the Arashiyama restaurant are unscheduled. The original Fushimi Inari option remains in place. D1 verification confirmed the schedule and shared edit tables were untouched.
- [x] Push the frontend in `771c7d1` and deploy it through [GitHub Pages run 48867302306](https://github.com/jxiao/travel/actions/runs/48867302306). Verify all 31 published files match the packaged build, anonymous API access returns 401, and a signed-in session returns the four recommendation cards with directions data.

## Resume

Use the public `jxiao/travel` checkout at `/workspace/travel-public`. Start with `git status --short --branch` and `git log -8 --oneline`; fetch `origin/main` before editing and preserve any existing work. The production frontend is `https://jxiao.github.io/travel/`. Fetch `runtime.json` there to identify the active API. Follow the README for local checks and packaging. Keep account credentials, production trip records, and exports in private storage. Use fictional trip data for browser tests. Check the latest Pages run and production state before retrying a release or reapplying data changes.

The prepared private update script is `/workspace/travel/var/update-mobile-recommendations.py`. It uses the configured Cloudflare account and D1 token, inserts missing places by stable ID, adds a shortlist, and verifies that the schedule is unchanged. It stores the prior recommendation fields privately. The Worker and D1 schema already support this update. Push the frontend to `main` and run `gh workflow run pages.yml --ref main -f api_origin=<production API origin>`, then watch the resulting run and verify the Pages shell, API authorization, and the four cards.

For follow-up phone checks, sign in, open **Explore → Recommended**, copy an address, and add or move a fictional stop. In **Trip → Offline access**, save a fictional itinerary, reload with the network offline, unlock it, and check the day and bookings. Verify that the offline copy opens read-only and that explicit sign-out clears it. An iPhone Home Screen install can be checked on-device using the README.
