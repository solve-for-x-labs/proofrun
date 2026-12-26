# Security Policy

## Supported Versions

Security fixes are backported to the active `v3.x` release line and published to npm with GitHub Actions OIDC Sigstore provenance attestations.

| Version | Supported |
| --- | --- |
| `3.x` (`@v3`) | Yes |
| `< 3.0.0` | No — please upgrade to `@solve-for-x-labs/proofrun@latest` |

---

## Reporting a Vulnerability

Please **do not** disclose suspected security vulnerabilities in public GitHub issues or discussions.

1. Use GitHub's **Private Vulnerability Reporting** ([Report a vulnerability](https://github.com/solve-for-x-labs/proofrun/security/advisories/new)) on `solve-for-x-labs/proofrun`.
2. Include reproduction steps, affected component (`bin/`, `extension/`, `action.yml`, or `docs/index.html`), and impact assessment.
3. We aim to acknowledge reports within **48 hours** and publish a coordinated patch release as quickly as possible.

---

## ProofRun Fail-Closed Security Architecture

ProofRun is designed from the ground up for zero telemetry and fail-closed secret handling:

- **100% Local Execution**: Neither the CLI, Local Studio, Browser Web Studio, nor the Chrome Extension sends screenshots, DOM content, or audit findings to ProofRun servers.
- **Zero Secret & Cookie Persistence**:
  - Detected client secrets (`leaked-secret`) are strictly masked (`prefix****last4`) before entering any manifest, HTML report, SARIF output, or AI fix prompt.
  - Auth headers (`--header`), session cookies (`--cookie`, `--storage-state`), and cookie hygiene checks (`insecure-cookie`) **never** write raw tokens or cookie values to disk.
  - No-Code Vibe Flow recordings automatically redact passwords, OTPs, CVVs, card numbers, and bearer tokens into `$PROOFRUN_SECRET_N` environment placeholders.
- **Strictly Opt-In Read-Only Security Probes (`--probe-security`)**:
  - Active checks (Supabase PostgREST RLS open tables, `/.env`, `/.git/HEAD`, `*.js.map`) are disabled by default and run strictly read-only `GET`/`HEAD` requests only when explicitly enabled.
  - Supabase checks are capped at 3 tables with `limit=1` and **never** store or print row data; `/.env` checks never store file contents.
- **SSRF Hardening (`proofrun links`)**:
  - Multi-page link crawling blocks private, loopback, link-local, and cloud metadata IP ranges (`169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `::1`, `.local`, `.internal`) on public origins.
- **Minimal Chrome Extension (MV3) Permissions**:
  - Requests only `activeTab`, `scripting`, `sidePanel`, and `storage` at install time, with explicit single-origin `optional_host_permissions` only when the user clicks Re-Audit or Security Probe. See the live [Privacy Policy](https://solve-for-x-labs.github.io/proofrun/privacy.html).
