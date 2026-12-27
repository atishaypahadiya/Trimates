# Kerckhoffs

Security verification for apps on Supabase and Firebase.

Part of [Trimates](https://atishaypahadiya.github.io/Trimates/#kerckhoffs), three verifiers for your web app.

Kerckhoffs checks the apps coding agents write. It reads your source, your build and your access rules, and shows you what an attacker could reach.

<!-- run: cwd=trimates/packages/kerckhoffs expect=1 stdout="^complete: [0-9]+ finding" -->
```sh
node bin/kerckhoffs.js ./my-app
```

**Scan.** See your app as an attacker would. Source, bundles, migrations and rules, read together.

**Verify.** Check every rule against your intent. Say who should reach each table, and Kerckhoffs checks the rest.

**Fix.** Every finding comes with its fix: the place, the rule and the change to make.

Tested on 64 held-out cases. Given your access rules, it caught 48.

## Get started

You need Node.js 22 or later. Clone the release from the Trimates repository, where Kerckhoffs lives, then scan the folder that holds your app's `package.json`.

<!-- run: needs=network -->
```bash
git clone --depth 1 --branch kerckhoffs-v0.8.0 https://github.com/atishaypahadiya/Trimates.git ~/trimates
```

<!-- run: expect=1 stdout="^complete: [0-9]+ finding" -->
```bash
node ~/trimates/packages/kerckhoffs/bin/kerckhoffs.js ~/code/your-app --out ~/your-app-report.json
```

## A real result

Here Kerckhoffs scans a small Express app with three planted token defects, and finds all three. The last note lists what is left to look at by hand. The test suite reruns this command and compares its output line by line.

<!-- run: output-of="node bin/kerckhoffs.js fixtures/jwt-unverified/vulnerable" -->
```text
$ node bin/kerckhoffs.js fixtures/jwt-unverified/vulnerable
error   jwt-unverified  server/session.js:23  server/session.js:23 verifies a token with ignoreExpiration: true, so a token that has expired, or was stolen long ago, is still accepted. Remove the option: the verify call checks exp (and nbf) by default.
error   jwt-unverified  server/session.js:9  server/session.js:9 reads a token's claims with jwt.decode, which never checks the signature: the claims (the user id, the role) are whatever the client wrote, and anyone can sign in as anyone. Verify the token first, against your key and with an allow-list of algorithms (jwt.verify(token, key, { algorithms: ['HS256'] }), or jose's jwtVerify), and read the claims from what it returns.
error   jwt-unverified  server/session.js:18  server/session.js:18 reads a token's claims with a hand-rolled base64 decode of the payload, which never checks the signature: the claims (the user id, the role) are whatever the client wrote, and anyone can sign in as anyone. Verify the token first, against your key and with an allow-list of algorithms (jwt.verify(token, key, { algorithms: ['HS256'] }), or jose's jwtVerify), and read the claims from what it returns.
info    route-callers  server.js:7  Check by hand: For 1 route it could not be told whether a stranger is turned away:
  server.js: GET /api/me (line 7)
1 route asks nobody, and sounds by name like one for everyone:
  server.js: POST /api/session/refresh (line 8)
 This is not counted as a problem: whether each is meant for everyone is yours to say.
complete: 4 finding(s), 1 of them info, which do not fail the run. Report: dist/reports/vulnerable/report.json
```

## Responsible use

Run it on apps you own.

## Part of a set

Three verifiers for your web app. [Itten](https://github.com/atishaypahadiya/Itten) verifies the design. Kerckhoffs verifies the security. [Erlang](https://github.com/atishaypahadiya/Erlang) verifies the load. Run one, or run all three. They share a report format and run as one CI step.

## Documentation

The [documentation](docs/README.md) holds the tutorial, the reference for every check, the evidence and the known limits.

## Licence

Kerckhoffs is under the [MIT License](LICENSE), and the text in `docs/`, `reference/`, `research/` and `skills/kerckhoffs/reference/` under [CC BY 4.0](docs/LICENSE). The bundled Public Suffix List, in `vendor/publicsuffix/` and `skills/kerckhoffs/vendor/publicsuffix/`, is under the [Mozilla Public License 2.0](vendor/publicsuffix/LICENSE).
