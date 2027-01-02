# Live mode

With `--live <url>`, Kerckhoffs 0.5.0 also sends requests to your app running on your own machine, then merges what it observes with the static findings. This page explains the rules that mode follows and why. The exact rules are in [Live mode in the contract](../CONTRACT.md#live-mode), and the code is `checks/live.js` and `lib/live.js`.

## Loopback only

The target must be `127.0.0.1`, `::1` or `localhost`, and `localhost` must resolve to those addresses only. The host is resolved again before every request, and no redirect is ever followed: a 3xx response is read as an answer and not obeyed. Any other target is refused, with exit code 2, before a request is sent. In a throwaway copy alone, a request may also go to that machine's own address on its network, which does not leave the machine.

The reason is that a tool that sends attack-shaped requests is only safe when it cannot be pointed at someone else's server, by mistake or by a redirect. Testing an app on loopback still finds what matters, because the code under test is the code that ships. A request is never sent to a deployment, a database or any third party.

## Only looks, unless it is a copy

Kerckhoffs sends the address you give it only requests that look (`GET`, `HEAD`, `OPTIONS`). It doesn't sign in, try a password or send a write there. Those go only to a throwaway copy of the app, such as the one Trimates makes.

## Test accounts, by name only

In such a copy, some probes act as a signed-in user, for example to see whether account `a` can read account `b`'s records. The brief's `live` section says how to sign in and names two ordinary test accounts by the environment variables that hold their credentials. The brief never holds a credential, and the variable names must start with `KERCKHOFFS_LIVE_`. A brief comes with the code it describes, so without that prefix a planted brief could choose any variable in your shell, such as a cloud key, and have it sent to the target. A URL with credentials in it is refused for the same reason.

## Nothing is changed that the probe did not create

The probes read, write only to ids that do not exist (`kerckhoffs-probe-0`), or create records as account `a`. In a throwaway copy, they also change records that they just made, to see whether account `b` can change what belongs to `a`. That is sent only where the code shows that the request reaches the one record its address names. A write route with no id in its path is not sent to, and a note says so. This keeps a run safe against a development database that holds data you care about.

## Evidence without contents

A live finding lists each request that showed it: the method, the concrete path, who sent it, the status, and any header the probe set. It never holds a body, a cookie, a token or a credential, for the same reason a static finding never holds a secret.

## The timing rules

One live check can depend on time. `auth-rate-limit` sends each sign-in route five rounds of wrong attempts, one request at a time, and judges whether the app limits them ([Rate limits and timing](../CONTRACT.md#live-mode)).

- Counts decide first. A 429, a `Retry-After` on a refusal or a falling remaining count is a limit, and then no time is read.
- Only without a limit is time read, under the timing rule every specialist in the set shares. Each round's median, less a control request sent beside it, is compared with the probe's first attempt less its control. A round is slowed when it is over 1.5 times that, plus 50 ms.
- No round slowed is a finding. Every round slowed is info: a delay slows one client but does not stop parallel ones. A mix of slowed and not is info, "Timing unreliable".

Info never fails a run. Subtracting a control keeps a busy machine from reading as a slow app, and a result the rounds disagree on is reported as unreliable instead of as a pass or a failure.

## One app per run

The target serves one app. When the scanned directory holds routes from more than one project, Kerckhoffs cannot know which one the target serves, so the route probes are not sent and the run is marked incomplete with a message saying to scan the served project's own directory. Probes that need no route, such as response headers, cookies and served dotfiles, still run.
