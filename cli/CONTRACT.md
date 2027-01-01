# Contract

What Trimates holds each inspector to when it runs one: Kerckhoffs, Itten and Erlang. The code is in `src/inspectors/` and `src/sandbox/fence.ts`.

## Every run

An inspector runs inside a macOS sandbox profile that Trimates writes for that run.

- It writes nothing in the project, in Trimates' home folder or in its own checkout. Its report goes to a folder of Trimates' own, which is removed when the run ends.
- It reads no credential file. Under the home folder and the project, these names are refused at any depth: `.env` and every `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*credentials*.json`, any name containing `secret`, and `id_rsa`, `id_dsa`, `id_ecdsa` or `id_ed25519`. The home folder's credential folders, such as `~/.ssh` and `~/.aws`, and Trimates' own home are refused whole.
- Kerckhoffs is a security scanner and must find committed keys, so it reads the folder it scans whole, credentials included. What it says about a secret is held to the rule below.
- Itten keeps the full block. Erlang keeps it too, with the exception for example env files below and one more: a source file or migration (`.ts`, `.js`, `.sql`, `.prisma` and their kin) that only the word `secret` in its path keeps closed. Trimates reads each of these first, and only what reads as a program and shows no key is opened, by its own path and in a second run. A key, a list of settings or anything else under such an ending stays closed, as do links to them, and one it takes for a program by mistake gives away no more than a line number. Nothing Erlang prints or writes in that run is passed on: of what it finds there, Trimates keeps the check, the severity, the file and the line, and puts it in words of its own.
- What an inspector prints and reports is scrubbed of keys before it reaches the screen, the model or a saved session.

## What Kerckhoffs may say about a secret

Kerckhoffs reads real `.env` files and keys in code by design. **What reaches the screen, a saved session, the run's output or the model about a secret is where it is, what kind it is and a masked fingerprint, never the value.** Kerckhoffs already refuses to write a value of 8 or more characters into a finding. Trimates enforces the rule itself as well:

- Trimates writes each finding about a secret in its own words, from the fields of the report that hold no part of the value. These are the file and line, the issuer and kind, the variable's name, and the fingerprint: the issuer's fixed prefix, such as `sk_live_`, and the length. A prefix is shown only when it is at most half the secret and leaves 8 or more characters unsaid. Kerckhoffs' own message is dropped, and so is its printed line for that finding.
- A printed finding line that no finding in the report vouches for, as in a run stopped before its report, shows none of Kerckhoffs' words.
- Before the run, Trimates reads every env file in the folder and below: `.env`, every `.env.*`, any `*.env` and `.envrc`, except under `node_modules` and `.git`, and never through a link. After the run, it reads the exact span at each place a finding about a secret gives. Every value from both is hidden as `[hidden]` in all that comes back. Keys of known shapes are hidden too (Stripe, AWS, GitHub, Slack, GitLab, SendGrid, Supabase, Resend), and so is a URL's password. When an app does not start, the one line of its log that is shown keeps only plain words, setting names, addresses and names from the project's own code, and hides whoever a sign-in failed for. A secret that is one plain lowercase word, and is in no file Trimates read, can still get through there.
- Kerckhoffs' printed lines are held until it ends, so each is hidden with everything the run made known.
- When Kerckhoffs fails, the model is told how it ended, not what it printed: that can quote any file it read. What it printed stays on the screen, hidden as the rest is.
- When an app does not start in the VM, the model the run's question names is sent the end of the install's and the app's log, the names of the project's files, and the files it asks for. The project's secrets are hidden in the log inside the VM and again on this computer. An env file, a key file or a folder named for secrets is never sent, and a value whose name says it is a secret, or that looks like a key, is masked in the rest. It answers with a recipe, never a command of its own: each command must stand on the line of the project's file it cites.
- To try what is behind a sign-in, Trimates signs two people up in the copy with the app's own sign-up, or better-auth's where the project uses it, under addresses at example.com and passwords made for that run, or uses a sign-in the project's seed has written down. Every request goes to the app in the VM. The names and passwords are given to Kerckhoffs' probe there and to nothing else, and none comes back.
- When rows are counted in the VM, copies of rows go only into, and a table is held for a minute only in, the database Trimates made there. It must be on the VM's own address, hold a mark made for that run, and be the one every database setting of the app names; else nothing is written. What comes back is names of tables and columns, routes and numbers, never a row or a query.

The limit: Trimates cannot know a value from a file other than an env file when no finding places it and it has no known key's shape. Such a value could appear only in text Kerckhoffs prints outside its findings, such as a crash message. That text reaches the screen and the saved session, never the model.

## The one exception: example env files, for Erlang

This is a deliberate exception to the env block, and it applies to Erlang alone. Erlang reads the database settings in a service's example env file, the one committed in place of the real `.env`, to tell a direct connection from a pooled one.

Erlang may read a file at the top of the folder it scans whose name is `.env`, then anything, then one of these suffixes:

- `.example`
- `.sample`
- `.template`

So `.env.example`, `.env.prod.example` and `.env.local.example` may be read. `.env`, `.env.local`, `.env.production`, `.env.development`, `.env.dist`, any other env file, and an example file in a subfolder stay refused. The test is the suffix, not a list of names.

**A finding or report may name the key and the file it read, never the value.** Trimates enforces this itself rather than trusting Erlang to keep it:

- Before the run, Trimates reads each of those files. The sandbox then lets Erlang read those very files by their paths, and no file created later. A link is never let through.
- If a file is a link, larger than 256 KB, or cannot be read, Trimates does not open the exception for that run. Erlang then reports the file as unread, and the run is partial.
- Every value in those files is hidden as `[hidden]`: in each line Erlang prints, each finding and each note. So is each line of the file whole, and a URL's password, user, host and query values. So is every run of 8 or more characters on any line, comments and values that span several lines included. What stays visible is what a finding may name: a key the file assigns on a line of its own, not commented out, such as `DATABASE_URL`, and a file name such as `.env.example`. Plain lowercase words stay visible too. A value is hidden even when it reads like a key name, since an AWS key ID is all capitals too. After a quoted value that does not plainly end on its line, no later key stays visible: where the value ends is then a guess, and a wrong guess must hide more, never less.
- Erlang's printed lines are held until it ends. If an example file changed, or another appeared, while it ran, nothing it said is kept or shown.

Text shorter than 8 characters, such as a port or `true`, and plain lowercase words, such as `postgres`, are not hidden: they cannot be told apart from ordinary text. A password in a URL is hidden from 4 characters.
