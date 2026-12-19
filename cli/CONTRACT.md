# Contract

What Trimates holds each inspector to when it runs one: Kerckhoffs, Itten and Erlang. The code is in `src/inspectors/` and `src/sandbox/fence.ts`.

## Every run

An inspector runs inside a macOS sandbox profile that Trimates writes for that run.

- It writes nothing in the project, in Trimates' home folder or in its own checkout. Its report goes to a folder of Trimates' own, which is removed when the run ends.
- It reads no credential file. Under the home folder and the project, these names are refused at any depth: `.env` and every `.env.*`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*credentials*.json`, any name containing `secret`, and `id_rsa`, `id_dsa`, `id_ecdsa` or `id_ed25519`. The home folder's credential folders, such as `~/.ssh` and `~/.aws`, and Trimates' own home are refused whole.
- Kerckhoffs is a security scanner and must find committed keys, so it reads the folder it scans whole, credentials included. Key-shaped text in what it reports is masked.
- Itten keeps the full block. Erlang keeps it too, with the one exception below.
- What an inspector prints and reports is scrubbed of keys before it reaches the screen, the model or a saved session.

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
- Every value in those files is hidden as `[hidden]`: in each line Erlang prints, each finding and each note. A URL's password, user, host and query values are hidden too. So is every run of 8 or more characters on any line, comments and values that span several lines included. What stays visible is what a finding may name: the keys the file assigns, by their exact names, such as `DATABASE_URL`, and a file name such as `.env.example`. Plain lowercase words stay visible too. Text shaped like a key name is still hidden unless the file assigns that name: an AWS key ID is all capitals too.
- Erlang's printed lines are held until it ends. If an example file changed, or another appeared, while it ran, nothing it said is kept or shown.

Text shorter than 8 characters, such as a port or `true`, and plain lowercase words, such as `postgres`, are not hidden: they cannot be told apart from ordinary text. A password in a URL is hidden from 4 characters.
