# Who it's for

Itten 0.7.0 serves two kinds of reader. For each, this page says what it does today and what the [roadmap](../../ROADMAP.md) has next.

## A person or a coding agent building a site to a brief

- **Today.** The inspector holds the rendered page to the project's own system file: its spacing, type and radius scales, its motion and its target sizes. Without a system file it judges the page's values against each other. The protocol turns the project's inspiration into that file (`protocol/01-teardown.md`, `protocol/02-system.md`). The fast tier answers after each change, and `itten fix` writes <!--n:fix-classes-->6<!--/n--> classes of mechanical fix into the source and inspects each one again.
- **Next.** Pages behind a login, states other than the default (hover, focus, error) and a lint that reads source before a page is rendered. None of these is built; `ROADMAP.md` lists the last two as ideas and does not schedule the first.

## A team that reviews pull requests

- **Today.** The GitHub Action (`action.yml`) inspects the project's pages in Chromium and WebKit on every pull request, keeps one comment with the counts and what is new or fixed since the committed baseline, and uploads the report. Its `fail-on` input defaults to `warnings`, so an error or a warning fails the job.
- **Next.** Several workers claiming packets of findings without colliding, and a protocol for fixing them in parallel. Neither is built; `ROADMAP.md` places them in 0.5.x.
