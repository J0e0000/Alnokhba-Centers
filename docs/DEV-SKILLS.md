# Install provenance — skills added 2026-11-18

Verified by online inspection before install (repos, npm metadata, licenses, activity).
Installed by **manual file copy** — deliberately NOT via `npx skills add` (avoids executing
third-party installer code and its telemetry; same end result: skill files under `skills/<name>/`).

## modern-web-guidance (GoogleChrome/modern-web-guidance @ 64a6d708f5a4)
- Apache-2.0 · npm `modern-web-guidance` 1.0.1 · 0 runtime deps · dev-only guidance pack.
- NOTE: the proposal said `GoogleChromeLabs/...` — that org/repo 404s; real repo is `GoogleChrome/...`.
- Guides are local markdown (offline). The SKILL.md may invoke the npm CLI for search — that CLI
  needs network and runs third-party code; prefer reading the guide files directly when offline.

## taste-skill (Leonxlnx/taste-skill @ f6b76575f949)
- MIT · skill `design-taste-frontend` (tasteskill 2.5.1) · SKILL.md + references/ + library/ + scripts/.
- Omitted `assets/` (38MB of reference imagery — not needed for the principles; also protects the
  agent's image/context budget).
- ⚠️ CAUTION: `scripts/*.mjs` execute local Node + headless Chrome and the upstream SKILL.md
  ships a Claude **Stop-hook** command (`gate.mjs --hook claude`). The hook is NOT wired here —
  files are inert until an agent explicitly runs them. Review scripts before first execution.

## security-audit (cloudflare/security-audit-skill @ c1c8a8c14710)
- MIT · pure audit methodology (RECONNAISSANCE / HUNTING / ATTACK-CLASSES + report-schema.json
  + two zero-dependency JSON validators). Read-only by design; never grants credentials —
  run audits against source code and public probes only, never with production secrets.
