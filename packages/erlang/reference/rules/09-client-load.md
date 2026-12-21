# Client load

The load an app's own frontend puts on its backend: requests that no person asked for, sent because of how the page is written. One mistake here is multiplied by every open tab. The evidence is the libraries' and the platform's own documentation, so every rule here is `practice`.

### CLT-01 · An effect that calls the API runs when its inputs change, not on every render
Strength: MUST · Evidence: practice · Check: static

A React effect that sends a request has a dependency list, and nothing in the list is an object, array or function made in the component body. Such a value is new on every render, so the effect, and its request, run again after every render; if the effect also sets state, each run causes the next.

*Why:* with no list, "your Effect will re-run after every commit of the component" [S50]. With an object in it: "each newly created object and function is considered distinct from all the others", so a component that builds its options object in its body "re-synchronizes your Effect" on every render [S49]. React's own warning: "Unnecessary dependencies may cause your Effect to run too often, or even create an infinite loop" [S49].

Sources: [S49][S50]

### CLT-02 · Polling stops while nobody is looking
Strength: SHOULD · Evidence: practice · Check: static

A page that polls its backend skips the request while the tab is hidden, and asks once when the tab is shown again. A timer that polls regardless makes the load the number of open tabs, not the number of people looking.

*Why:* the Page Visibility API exists for this: "letting a page avoid performing unnecessary tasks when the document isn't visible" [S55]. Browsers only slow a hidden tab's timers ("throttled in background/inactive tabs" [S55]); they do not stop them. The fetching libraries pause by default: SWR's `refreshWhenHidden` and `refreshWhenOffline` "are disabled by default so SWR won't fetch when the webpage is not on screen" [S52].

Sources: [S52][S55]

### CLT-03 · Refetch defaults are a decision on an endpoint that costs something
Strength: SHOULD · Evidence: practice · Check: static

For an endpoint whose handler does real work, how often a data-fetching hook asks again is chosen, not inherited: how long an answer counts as fresh, and whether a tab switch refetches.

*Why:* the defaults favour freshness. TanStack Query's hooks "by default **consider cached data as stale**", and "Stale queries are refetched automatically in the background when" a new instance mounts, the window is refocused or the network reconnects; failures "are **silently retried 3 times, with exponential backoff delay**" [S53]. SWR sets `revalidateOnFocus = true`, `revalidateOnReconnect = true` and `revalidateIfStale = true`, with `dedupingInterval = 2000` and `focusThrottleInterval = 5000` milliseconds between them [S51]. Each is a sound default for a cheap read and a multiplier on a costly one.

Sources: [S51][S53]

### CLT-04 · A reconnect waits longer each time, with jitter
Strength: SHOULD · Evidence: practice · Check: static

A client that reopens a dropped connection (a WebSocket) waits before it does, longer after each failure up to a cap, and by a randomised time. A fixed delay brings every client back at the same moment.

*Why:* it is RTY-03 for a connection that every client lost at once: a restart or a deploy drops them all together. "If errors are caused by load, retries can be ineffective if all clients retry at the same time"; "Jitter adds some amount of randomness to the backoff to spread the retries around in time" [S19].

Sources: [S19]
