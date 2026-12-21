# Rendering

Which pages are rendered again for every visitor, and whether they must be. A page built once and served from a cache costs the server nothing per visit; a page rendered per request costs a render and its data reads every time. These rules are for the Next.js App Router without Cache Components, where one line can move a whole route from the first kind to the second. The evidence is Next.js's documentation, so every rule here is `practice`.

### RND-01 · A request read in a shared layout is a decision
Strength: SHOULD · Evidence: practice · Check: static

A layout reads the request (`cookies()`, `headers()`) only when every page under it is per-visitor anyway. A layout is part of each route below it, so a read there makes all of them dynamic.

*Why:* "Without Cache Components, using `cookies` in a layout or page opts the route into dynamic rendering" [S56]; `headers` is "a Request-time API whose returned values cannot be known ahead of time" [S57]. That every route under the layout is affected follows from what a layout is; the documentation does not say it in one sentence.

Sources: [S56][S57]

### RND-02 · Data that is the same for every visitor has a lifetime
Strength: SHOULD · Evidence: practice · Check: static

A fetch on a page that does not read the request is given a lifetime (`next: { revalidate: N }`), not `cache: 'no-store'` or `revalidate: 0`. Without one, the page is rendered and the data fetched for every visitor, though each gets the same answer.

*Why:* `no-store` means "Next.js fetches the resource from the remote server on every request, even if Request-time APIs are not detected on the route" [S58], and such a fetch will "make the route dynamically rendered" [S59]. A number gives "a cache lifetime of at most `n` seconds" [S58].

Sources: [S58][S59]

### RND-03 · A page with nothing per-visitor on it is not forced dynamic
Strength: SHOULD · Evidence: practice · Check: static

`export const dynamic = 'force-dynamic'` and `export const revalidate = 0` are for pages that differ per request. On a page whose tree reads nothing from the request, a period (`revalidate = N`) keeps it fresh at a fraction of the cost.

*Why:* `force-dynamic` will "Force dynamic rendering, which will result in routes being rendered for each user at request time", and `revalidate = 0` will "Ensure a layout or page is always dynamically rendered" [S59]. The alternative is to "Set the default revalidation frequency of a layout or page to `n` seconds" [S59].

These rules do not apply once `cacheComponents` is enabled: `dynamic`, `revalidate` and `fetchCache` are "removed when Cache Components is enabled" [S60], and under that model reading `cookies()` "doesn't opt-in the whole route into dynamic rendering, the way the previous rendering model did" [S61].

Sources: [S59][S60][S61]
