# Mobile trip update

Started December 11, 2026 from `8a01966`, the GitHub Pages production revision at the start of this work.

## Scope and checkpoints

- [ ] Audit the current app on a phone-sized viewport. Walk through opening a day, finding a place, getting directions, and making a shared edit. Check wider layouts and evaluate whether iPhone Home Screen installation covers the same travel workflows as a native build.
- [ ] Make Bar Blen Blen Blen, The SG Club, Fushimi Inari Taisha, and Kushiryu easy to find. Verify venue details where possible, keep flexible recommendations in Saved Places, and preserve any existing plans for the same place. Apply real trip changes through the private backend.
- [ ] Ship the highest-impact phone improvements from the audit. Prioritize day navigation, finding recommendations, editing with clear feedback, and practical access during poor connectivity.
- [ ] Build and run the existing checks. Exercise the phone flows in a browser and cover at least one small-screen layout and a desktop layout.
- [ ] Commit each completed phase, push the release, run the GitHub Pages deployment workflow, and verify the live app and recommendation records. Update this file with completed work, skipped items, and exact recovery steps for anything pending.

## Resume

Use the public `jxiao/travel` checkout at `/workspace/travel-public`. Start with `git status --short --branch` and `git log -8 --oneline`; fetch `origin/main` before editing and preserve any existing work. The production frontend is `https://jxiao.github.io/travel/`. Fetch `runtime.json` there to identify the active API. Follow the README for local checks and packaging. Keep account credentials, production trip records, and exports in private storage. Use fictional trip data for browser tests. Check the latest Pages run and production state before retrying a release or reapplying data changes.
