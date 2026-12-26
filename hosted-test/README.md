# Fictional Hosted Test Preparation

This is a separate, single-user Cloudflare Workers/D1 adapter. It reuses the
unchanged Spanish screen from `../mobile-prototype/public/`. It does not import
athlete records, Strava, the book, existing services, or the local simulator's
database. **Use fictional data only.**

## Local checks

From the workspace root:

```powershell
cd hosted-test
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run build
```

Dependencies are project-local and pinned in `package-lock.json`. The tests use
the Workers runtime and local D1 emulation through Miniflare, not a fake D1
implementation. Their temporary state is outside the workspace and removed
after the run. They check the public shell, authentication/origin rejection,
validation, concurrent retries, conflicts, pagination and restart persistence.
The emulator is not proof of deployed D1 or Android behavior.

Observed preparation checks: 10 local runtime tests pass, including independently
derived rejection-state, transaction-failure and cross-kind restart probes;
the original prototype's 14 tests pass unchanged; the local build succeeds and
all 7 built public files match the original bytes. The independent verifier
inspected source and supplied probes; the parent executed them, not the verifier.

## Contract and safety

The four API routes, payloads, response envelopes, Canary dates and missing-data
semantics match the local simulator. Requests have a 16 KiB body limit.
Request IDs are unique across meals and readiness. One D1 transaction inserts
if absent and reads the saved record: a retry returns the original record;
conflicting reuse returns 409. Acknowledgements follow the completed batch.
The schema creates only new fictional tables; it is not an existing-data migration.

The browser key remains in memory. Configure a new random private key as the
`COACH_TOKEN` secret, never in source, URLs, logs or browser storage. The existing
per-tab pending queue is unchanged: closing the tab can lose unsent entries.
Shared-key access is a personal simulator, not production user identity.
Authenticated responses are `no-store`; only the public screen is cached by the
service worker. Explicit same-origin checks reject cross-origin requests.

The local simulator and its loopback-only CLI remain unchanged. The CLI is
**not** a hosted retrieval client. Fixtures are prepared for the first authorized
context/write date and persist; other dates show missing plan data, not rest.

## Deployment is intentionally pending

`workersDev` and preview URLs are disabled; the non-development origin is an
invalid placeholder. These settings are safeguards, not permission to deploy.
Do not run a deployment or provisioning command yet.

Before any remote operation, obtain explicit authorization for the account,
new Worker/database names, exact create/read/write/deploy operations and
credential/session to use. Check name collisions without changing existing
resources, select an authorized endpoint, configure its exact HTTPS origin,
provision a **new isolated** D1 database, apply `schema.sql` only there, and set a
new secret privately. Do not copy the prototype database or real athlete data.
Do not assume the Cloudflare MCP OAuth session is a CLI login.

After an authorized deployment, test denied access, fictitious meal/readiness
save/reload, retry without duplication, and Android use with the PC off.
Costs, remote permissions and actual mobile behavior remain unverified.

`npm run dev` is loopback-only but requires an ignored `.dev.vars` secret and
local D1 schema initialization. It is not a one-command setup at this stage.
The original validated prototype remains the supported manual local trial.
