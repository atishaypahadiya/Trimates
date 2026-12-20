# Limits

This page states what a run of Itten 0.7.0 covers, as what it measures and where. The [roadmap](../../ROADMAP.md) says which of these the next versions widen.

- **Sessions.** Each page loads as a first-time visitor sees it, in a fresh browser context, with only the cookies and storage the page sets during the run. Pages behind a login wait for a later version; the roadmap has yet to schedule them.
- **States.** A run measures each page in its default state. It hovers, focuses and clicks in the motion pass, to start motion, and tabs through the page to see that focus changes a pixel (`focus-visible`), not whether the change is easy to see. Layouts for hover, focus, error, empty and loading states are an idea in `ROADMAP.md`.
- **Drawn content.** For `svg`, `canvas`, images, video and `role="img"` elements, the checks judge the outer box. The text checks read text nodes in the page's DOM; text drawn in `::before`, `::after`, shadow DOM, canvas or WebGL stays outside them. Contrast is judged against drawn pixels, so images and video behind text count there.
- **Browsers.** Chromium runs every check. WebKit and Firefox repeat the layout checks when they are installed. Firefox has run on Linux, on Itten's own fixtures, in the self-test. On macOS 27.2 and 27.3, Playwright's Firefox stops at launch with "Could not find profile folder", and the report names it in `engines.notRun`. Every recorded run is on macOS or Linux.
- **Timing.** On a quiet machine that draws with its GPU, a timing finding can fail a run. On a loaded machine or a software renderer, timing findings are info ([why](timing.md)).
- **Fonts.** Results reflect the fonts installed on the machine that runs the inspector.
- **Dark mode.** Layout checks run in light. Contrast and fonts run in light and dark.
- **`itten fix` on real sites.** Its written fixes are tested on Itten's own fixtures and mutants. On two real sites it ran with `--dry-run`, which plans fixes and writes none.
- **What CI runs.** The fixtures, the Action's tests, the skill and the documentation run in CI, on every push and pull request. The other gates run in the local check, on one Mac.
- **Load on your site.** A run loads a page many times, once for each width of each pass, so anything the page sends on load is sent each time. Inspect pages you are entitled to load that often. Every request in a run comes from the page; Itten's own code talks only to the browsers it drives.
