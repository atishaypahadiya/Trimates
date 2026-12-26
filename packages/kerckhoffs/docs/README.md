# Documentation

## Tutorial

- [Get a first finding on your own project](tutorial.md): from a fresh machine to a finding, with what the exit codes and the report say.

## Reference

- [Reference](reference/README.md): the command and its flags, every check with its rules and limits, the exit codes, the output format and the configuration keys, generated from the code.
- [The contract](CONTRACT.md): the inputs, outputs and guarantees in one page.
- [Decisions](decisions.md): the owner's decisions D1 to D8, cited from the code and the fixture catalogue.

## Explanation

- [Who it's for, and its limits](explanation/scope.md): who version 0.7.2 serves, what comes next, and what it does not read.
- [Evidence](explanation/evidence.md): the checks, the fixtures, the measurements on unseen cases, and what fails the build.
- [How sure a finding is](explanation/how-sure.md): on Hono and Fastify, which checks report a problem, which say check by hand, and what was measured for each.
- [How Kerckhoffs compares](explanation/comparison.md): against Semgrep Community Edition and Splinter.
- [How Kerckhoffs judges](explanation/design.md): why it reads and never runs, what complete and partial mean, why reports hold no secret values, and the set it belongs to.
- [Live mode](explanation/live-mode.md): the loopback rule, the test accounts and the timing rules.
- [Responsible use](explanation/responsible-use.md): whose code to scan, where `--live` may point, and the planted fixtures.

## For testers

- [Cold-reader task card](cold-reader-task.md): a session that tests whether a first-time reader gets from the README to a real finding.
