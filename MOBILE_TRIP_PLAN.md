# Mobile trip update

Started December 11, 2026 from `8a01966`, the GitHub Pages production revision at the start of this work.

## Scope and checkpoints

- [x] Audit the current app on a phone-sized viewport. At 390px and 320px the core layout fit, but the day controls and timeline links needed larger tap targets, the library had no shortlist, and updates were announced only to assistive technology. A fresh load always needed the API.
- [x] Build the phone improvements. Keep the shared web app and support iPhone Home Screen installation. Add a recommendation filter and day links, address copying and Apple Maps, bottom-aligned editing dialogs, visible save feedback, and an opt-in encrypted offline copy with read-only access. Retain the desktop layout and shared edit API.
- [x] Build and run the existing checks. Test the flows in an iPhone-sized Chromium profile and check the 320px and desktop layouts. Verify offline reload, passphrase unlock, and sign-out clearing the local copy. A physical iPhone is outside the test environment.
- [ ] Apply the four verified recommendations to the private backend. Keep the three new places unscheduled and preserve the existing Fushimi Inari option and shared edits.
- [ ] Commit each completed phase, push the release, run the GitHub Pages deployment workflow, and verify the live app and recommendation records. Update this file with completed work, skipped items, and exact recovery steps for anything pending.

## Resume

Use the public `jxiao/travel` checkout at `/workspace/travel-public`. Start with `git status --short --branch` and `git log -8 --oneline`; fetch `origin/main` before editing and preserve any existing work. The production frontend is `https://jxiao.github.io/travel/`. Fetch `runtime.json` there to identify the active API. Follow the README for local checks and packaging. Keep account credentials, production trip records, and exports in private storage. Use fictional trip data for browser tests. Check the latest Pages run and production state before retrying a release or reapplying data changes.

The prepared private update script is `/workspace/travel/var/update-mobile-recommendations.py`. It uses the configured Cloudflare account and D1 token, inserts missing places by stable ID, adds a shortlist, and verifies that the schedule is unchanged. It stores the prior recommendation fields privately. The Worker and D1 schema already support this update. Push the frontend to `main` and run `gh workflow run pages.yml --ref main -f api_origin=<production API origin>`, then watch the resulting run and verify the Pages shell, API authorization, and the four cards.
