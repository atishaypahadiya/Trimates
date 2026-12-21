# Dependencies

### DEP-01 · No dependency with a known vulnerability past its remediation window
Strength: MUST · Evidence: standard · Applies to: every direct and transitive dependency in the lockfile
Maps to: CWE-1395 · A03:2025 · ASVS 15.1.1, 15.2.1 (L1)

Record how quickly a vulnerable dependency must be updated at each severity, and ship nothing that has passed that time. Without a recorded policy, Kerckhoffs treats any known advisory with a fixed version available as overdue.

*Advisory table:* `dependency-advisory` checks lockfiles against a table shipped with Kerckhoffs, `data/advisories.json`: critical and high advisories for a few packages, each rechecked on its GitHub advisory page and dated, and never fetched at scan time [S127]. Every advisory a pinned version falls in is its own error, with GitHub's severity and the lowest fixed version above the pinned one. On a line that was never patched (next 11.x for CVE-2025-29927) the finding says so and names the nearest fixed version. `known-vuln-dependency` reads the owner's own advisory file instead, so with one present both checks may name the same advisory.

*Why:* ASVS 15.1.1 requires documented remediation time frames and 15.2.1 requires that no component has breached them [S2]. The Vulnerable Dependency Management cheat sheet recommends automated dependency analysis from the start of a project [S22]. A known advisory does not mean the vulnerable function is reached; reachability for JavaScript is not documented by the common scanners (see [../research/prior-art.md](../research/prior-art.md)), so the finding states the advisory and leaves reachability to the owner.

### DEP-02 · Every dependency exists and is the package intended
Strength: MUST · Evidence: research · Applies to: names added to `package.json` and other manifests
Maps to: CWE-1357, CWE-829 · A03:2025, A08:2025 · ASVS 15.2.4 (L3)

Before a new dependency is installed, confirm that the name exists on the registry, is the package the code expects (not a near-miss spelling), and has a history consistent with its use. A name that does not exist is a defect even though installation fails, because anyone can register it later.

*Why:* in a study of 576,000 code samples from 16 code-generating models, at least 5.2% of suggested packages from commercial models and 21.7% from open-source models did not exist, with 205,474 unique invented names [E14]. Any of those names can be registered by someone else and then installs without error. ASVS 15.2.4 requires that components come from the expected repository with no risk of dependency confusion [S2].

### DEP-03 · Commit a lockfile
Strength: SHOULD · Evidence: craft · Applies to: applications (not libraries)
Maps to: ASVS 15.1.2 (L2)

*Why:* a lockfile is the inventory DEP-01 and DEP-02 are checked against, and the input npm audit and OSV-Scanner read [S2]; see [../research/prior-art.md](../research/prior-art.md). Without one, the versions installed in production are whatever the registry served that day.

### DEP-04 · Load third-party scripts with Subresource Integrity
Strength: MAY · Evidence: standard · Applies to: scripts and styles loaded from a CDN
Maps to: CWE-829 · A08:2025 · ASVS 3.6.1 (L3)

*Why:* ASVS 3.6.1 [S2]. A script loaded from another host runs with the page's full authority; an integrity hash stops a changed file from running.
