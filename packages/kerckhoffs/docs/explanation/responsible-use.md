# Responsible use

Kerckhoffs is for code and deployments that are yours, or that you have the owner's written permission to test.

- Scan only directories you have the right to read. A report holds paths, line numbers and descriptions of defects, never a secret's value, but it is still a map of what is wrong, so keep it as private as the code.
- Point `--live` only at your own app running on your own machine. Kerckhoffs refuses any host other than `127.0.0.1`, `::1` and `localhost`, follows no redirect, and never changes a record it did not create.
- The planted fixtures in `fixtures/` hold deliberate defects and test-format keys. Run them locally and never deploy or expose them.
- Kerckhoffs never applies a fix. Read each suggested fix before you make it.
