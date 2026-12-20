# How it compares

[Lighthouse](https://github.com/GoogleChrome/lighthouse) and [pa11y](https://github.com/pa11y/pa11y) are two tools a reader may already run on a page. Their columns come from their own READMEs, read at commits [`ed5eb55`](https://github.com/GoogleChrome/lighthouse/blob/ed5eb559f5bb2422df28ec5f80766909acc3a460/readme.md) and [`5c3b418`](https://github.com/pa11y/pa11y/blob/5c3b4182f752cd145849f5b0fafd5cbbaa4f3da6/README.md) on 27 November 2026.

| | Lighthouse | pa11y | Itten 0.7.0 |
|---|---|---|---|
| What it judges | Performance, accessibility, best practices and SEO | Accessibility, against WCAG 2 A, AA or AAA, with HTML_CodeSniffer or axe | Layout, lines of text, contrast against rendered pixels, motion, and the project's own scales |
| Install | `npm install -g lighthouse`; also in Chrome DevTools and as an extension | `npm install -g pa11y` | A git submodule or `gh skill install`; not on npm |
| Help on the command line | `--help` | `--help` | `--help`: the usage and the flags |
| Widths | One emulated mobile or desktop screen | One viewport, set in its options | Four by default and the widths either side of each breakpoint; <!--n:full-widths-->41<!--/n--> with `--full` |
| Browsers | Chrome | The browser Puppeteer drives | Chromium; WebKit and Firefox repeat the layout checks |
| Pages behind a login | A guide in its docs | Actions (click, fill a field, wait) and request headers | None |
| Output | HTML, JSON or CSV | Command line, CSV or JSON | `report.json`, `report.html` and a crop of each finding |
| Failing a build | Through Lighthouse CI, a separate project | Exit 2 at a chosen level, or past a threshold | Exit 1 at `--fail-on`, warnings by default |
| Fixes | None | None | `itten fix` for <!--n:fix-classes-->6<!--/n--> mechanical classes |

**What they do that Itten does not.** Lighthouse measures load performance under network and CPU throttling, and audits SEO and best practices. pa11y runs the WCAG rulesets of HTML_CodeSniffer or axe, and can log in or click through a page before it tests. Both install with one npm command, answer `--help`, and can be called from JavaScript. Itten's checks cite five WCAG criteria (1.4.3 contrast, 1.4.4 resize text, 1.4.10 reflow, 2.3.1 flashes and 2.5.8 target size), so it is not an accessibility audit.

**What Itten does that they do not.** It measures each width as a fresh load, finds what changes across breakpoints and after a resize, judges contrast against the pixels behind the text (images and video included), holds spacing, type and radii to a declared system, judges lines of text, and gives each finding a crop and a fingerprint that a later run can be compared with.
