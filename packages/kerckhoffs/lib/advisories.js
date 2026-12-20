// Advisory files the owner's own tooling wrote (docs/decisions.md D2): the JSON
// of `npm audit --json` (report version 2, and the older version 1) or of
// `osv-scanner --format json`, at paths named in kerckhoffs.config.json
// ("advisories"). Read offline; Kerckhoffs never fetches advisories.
//
// Each file becomes entries: { name, advisories: [{ id, aliases, title, url,
// severity }], covers(version), fixFor(version), lockfile }. covers() judges
// a version by the advisory's own range, so a package upgraded since the
// file was written is no longer covered: the fix is re-checked by the
// lockfile, not by rerunning the tool. lockfile is a path hint (osv-scanner
// names its source; npm audit does not).

import { satisfies, osvCovers, compareVersions } from './semver.js';

const ghsa = (url) => String(url ?? '').match(/GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}/)?.[0] ?? null;

// The format of a parsed file: 'npm-audit-2', 'npm-audit-1', 'osv-scanner',
// or null.
export function formatOf(json) {
  if (json && typeof json === 'object') {
    if (json.auditReportVersion === 2 && json.vulnerabilities && typeof json.vulnerabilities === 'object') return 'npm-audit-2';
    if (json.advisories && typeof json.advisories === 'object' && !Array.isArray(json.advisories)) return 'npm-audit-1';
    if (Array.isArray(json.results) && json.results.every((r) => Array.isArray(r?.packages ?? []))) return 'osv-scanner';
  }
  return null;
}

// Entries from one parsed file, or null when the format is not one of these.
export function entriesOf(json) {
  const format = formatOf(json);
  if (format === 'npm-audit-2') {
    const out = [];
    for (const [key, v] of Object.entries(json.vulnerabilities)) {
      const own = (v?.via ?? []).filter((x) => x && typeof x === 'object');
      if (!own.length) continue;
      const name = typeof v.name === 'string' ? v.name : key;
      const fa = v.fixAvailable;
      out.push({
        format, name, lockfile: null,
        advisories: own.map((a) => ({ id: ghsa(a.url) ?? (a.source !== undefined ? `npm-${a.source}` : 'unnamed'), aliases: [], title: String(a.title ?? ''), url: String(a.url ?? ''), severity: a.severity ?? null, range: String(a.range ?? v.range ?? '') })),
        covers: (version) => own.some((a) => satisfies(version, String(a.range ?? v.range ?? '')) === true),
        fixFor: () => (fa === true ? { how: 'upgrade' } : fa && typeof fa === 'object' && typeof fa.name === 'string' ? { how: fa.name === name ? 'upgrade' : 'parent', name: fa.name, version: String(fa.version ?? ''), major: Boolean(fa.isSemVerMajor) } : null),
      });
    }
    return out;
  }
  if (format === 'npm-audit-1') {
    return Object.values(json.advisories).filter((a) => typeof a?.module_name === 'string').map((a) => ({
      format, name: a.module_name, lockfile: null,
      advisories: [{ id: ghsa(a.url) ?? (a.github_advisory_id || `npm-${a.id}`), aliases: (a.cves ?? []).map(String), title: String(a.title ?? ''), url: String(a.url ?? ''), severity: a.severity ?? null, range: String(a.vulnerable_versions ?? '') }],
      covers: (version) => satisfies(version, String(a.vulnerable_versions ?? '')) === true,
      fixFor: (version) => {
        const p = String(a.patched_versions ?? '');
        if (!p || p === '<0.0.0') return null;
        const m = p.match(/>=\s*(\d+\.\d+\.\d+[^\s|]*)/);
        return { how: 'upgrade', version: m && compareVersions(m[1], version) === 1 ? m[1] : '', range: p };
      },
    }));
  }
  if (format === 'osv-scanner') {
    const out = [];
    for (const r of json.results) for (const p of r.packages ?? []) {
      const name = p?.package?.name;
      if (typeof name !== 'string' || (p.package.ecosystem && p.package.ecosystem !== 'npm')) continue;
      const vulns = (p.vulnerabilities ?? []).filter((x) => x && typeof x === 'object' && !x.withdrawn);
      if (!vulns.length) continue;
      const affected = vulns.map((x) => (x.affected ?? []).filter((a) => a?.package?.ecosystem === 'npm' && a.package.name === name));
      out.push({
        format, name, lockfile: typeof r.source?.path === 'string' ? r.source.path : null,
        advisories: vulns.map((x) => ({ id: String(x.id), aliases: (x.aliases ?? []).map(String), title: String(x.summary ?? ''), url: `https://osv.dev/vulnerability/${encodeURIComponent(String(x.id))}`, severity: x.database_specific?.severity ?? null })),
        covers: (version) => affected.some((list) => list.some((a) => osvCovers(a, version))),
        fixFor: (version) => {
          let best = null;
          for (const list of affected) for (const a of list) for (const range of a.ranges ?? []) for (const e of range.events ?? []) {
            if (!e.fixed || compareVersions(e.fixed, version) !== 1) continue;
            if (best === null || compareVersions(e.fixed, best) > 0) best = e.fixed;
          }
          return best ? { how: 'upgrade', version: best } : null;
        },
      });
    }
    return out;
  }
  return null;
}
