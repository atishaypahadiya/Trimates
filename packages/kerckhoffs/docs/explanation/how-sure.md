# How sure a finding on Hono or Fastify is

A check may report a problem on these two frameworks only while at most 1 in 10 of its reports read so far was wrong. The others say `Check by hand`, with the reason, and never fail a run.

## Where the numbers come from

Findings from 306 public projects were read against the code, all but four of them by readers who hadn't worked on the checks. Mistakes they found were then fixed on the same projects, so these numbers say how the checks do on code they were tuned on, and an unseen project may do worse.

A report that a careful person could call either way counts as read and not as wrong.

## Checks that report a problem

| Check | Reports read | Wrong |
|---|---|---|
| `auth-rate-limit` | 80 | 5 |
| `client-derived-value` | 13 | 1 |
| `costly-unlimited` | 30 | 3 |
| `error-detail` | 152 | 13 |
| `input-bounds` | 31 | 2 |
| `mass-assignment` | 17 | 1 |
| `unauthenticated-write` | 42 | 1 |

A check with fewer than 30 reports read could be well over or under its share here.

## Checks that say check by hand

| Check | What it can't tell from the code |
|---|---|
| `csrf` | Whether another site can really send the request: cookie attributes and proxies are often set elsewhere. |
| `deny-by-default` | Whether a route is open on purpose. |
| `flow-order` | Whether a row called paid was marked by hand, or by a payment confirmed in a way that isn't followed. |
| `limiter-spoofable-key` | Whether a proxy in front writes the header, or the address is only what is left when nobody is signed in. |
| `limiter-unmounted` | Whether the limiter is used from code that wasn't read. |
| `object-ownership` | Whether a record is meant for more people than its owner. |
| `ssrf` | Whether the address is checked in a way that isn't followed. |

One kind of open route stays a problem under `deny-by-default`: one that lets anyone make an account with more rights than an ordinary one.

A check with a doubt about a single finding can also put that one by hand. The finding says why.

## Routes that were not judged

A route a check couldn't follow is named with the reason, and never passed over. This is common: `object-ownership` could not judge at least 43% of the routes in those projects.

## Express and Next.js

Findings there are not weighed this way, and none of these numbers are about them.
