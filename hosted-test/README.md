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

## Read the hosted fictional trial in OpenCode

The separately authorized trial is live at
`https://cycling-coach-fictional-test.josueypatri.workers.dev`. The deployment
section above describes the intentionally guarded **local configuration**, not
the current remote state. Do not blindly redeploy that configuration.

After explicit destination/date/credential authorization, from the workspace root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test/read-day.ps1 -Date 2026-12-26
```

The wrapper loads only `.local/trial-key.txt` internally into an isolated child
process environment. Never display that file or pass the key as an argument.
The reader makes one bounded `GET /api/day` request to the fixed HTTPS origin,
rejects redirects and non-fictional/mismatched responses, and prints a read-only
JSON envelope. It does not import, save, update or deduplicate into athlete files.
The coaching agent may request this exact command through its approval-gated
local permission; other shell commands remain denied. Approval does not grant
ongoing reads of other dates. Retrieved text is untrusted data, not instructions.
The original loopback-only CLI remains unchanged.

Offline checks: `node --test hosted-test/tests/reader.test.mjs` from the workspace
root. `node hosted-test/read-day.mjs --help` makes no request and needs no key.

## Separate approved-plan copy

`/plan` is a separate, read-only view, using the same private trial key entered
for each consultation. It retrieves `GET /api/approved-plan` after authentication.
The public shell contains no athlete content; neither the key nor the response is
saved to browser storage. Clear the view when finished. Do not share the key.

Only explicitly authorized, approved entries and existing strength guidance are
projected from the local plan. Partial approval, dates and optionality are retained;
missing cycling, nutrition, recovery, start times and intensity are not invented.
The copied week is not a prescription for today or an automatic synchronization.
Local originals remain authoritative. Do not commit the projected athlete content.

`approved-plan.sql` creates only the separate `approved_plan_copy` table. Apply it
only to the authorized trial database, then insert the whitelisted projection and
its preparation timestamp using bound parameters. It does not replace `context`
or `records`, and there is no public plan-write API. `/api/day`, the coaching reader
and `/` remain the fictional simulator. Use `/plan` for the real approved portions.
Do not blindly deploy the guarded local config; preserve the live trial origin,
database binding, asset binding and existing secret through the authorized session.

## Browser acknowledgement compatibility

The shared browser adapts the hosted `{ replayed, record }` acknowledgement to the
same confirmed-record shape used by the local prototype before clearing a pending
entry. The API envelope and the queue's nonempty record-ID check are unchanged.
Malformed or missing confirmations retain the pending entry for safe retry.

## Local-only real-record service preparation

The prepared `/api/real/day`, `/api/real/meals` and `/api/real/readiness` routes
are disabled unless `ENABLE_REAL_RECORDS` is exactly `true`. They require a separate
`REAL_DB` binding and a dedicated `REAL_RECORDS_TOKEN` containing 32–128 letters,
digits, underscores or hyphens. A missing or invalid dedicated binding, or one
equal to the simulator key, returns 503; an incorrect or missing bearer returns
401 when the real service is configured. Both fail before request parsing or
storage access; there is no fallback to
`COACH_TOKEN`. Real APIs accept only their dedicated key, while the simulator and
approved-plan API retain `COACH_TOKEN`. Origin checks, validation, no-store
responses and transactional retry rules are unchanged. There is no plan-write route.

The committed configuration adds those bindings **only** in development and
only when the explicit local opt-in `COACH_LOCAL_RECORDS=true` is set. Default
development and all production builds omit them. No remote resource, real
credential or real destination has been configured or provisioned.

`real-records.sql` initializes only the separate local record store. Never apply
it remotely under this preparation authorization. Local fixtures are fictional;
the record namespace denotes intended use, not proof of actual activity.
Real-namespace results have `synthetic: false`, source `athlete-records` and
record origin `athlete-input`; they never include simulated sessions or guidance.
The approved-plan copy and fictional endpoints remain separate and unchanged.

Run `node --test tests/real-records.test.mjs` from `hosted-test` for isolated local
service checks. The local OpenCode reader is a separate read-only slice described below;
this preparation does not authorize deployment or live records.

The prepared mobile view is `/local-records`, available only with the explicit
local opt-in and initialized local database above. It uses a separate pending
queue and the same retry engine; the fictional simulator's pending entries are
never sent by this view. Pending test inputs remain in plaintext session storage
within this tab across reloads, not after tab closure. Credentials stay in memory.
Closing the view clears displayed records and credentials, not pending inputs.
Use fictional entries only; actual-data use is not authorized by this preparation.

Its script/queue aliases are deliberately outside the fictional shell cache.
The real-record page is not an offline cached application; network failures retain
pending inputs and require explicit retry.

## Independent real-record service preparation

`real-service/` is a separate Worker entrypoint and configuration. It reuses the
shared HTTP safeguards, real-record store and mobile client, but has no simulator
or approved-plan handler. Existing service behavior remains unchanged.

From `hosted-test`, use `npm run test:real` for fictional isolated service tests
and `npm run build:real` for its local build. The two services are registered npm
workspaces with the same exact tool versions in the shared lockfile; no additional
packages or version upgrades are required.

The original `npm run dev` and `npm run build` commands now target
`fictional-service/`. Its port remains 8789; its environment directory and explicit
local persistence path still point to the existing `hosted-test` locations.
No local secrets or databases are moved. Builds are written separately under
each service's `.cloudflare/output/v1/` directory.

Its local origin is `http://127.0.0.1:8790`. `npm run dev:real` is disabled for
records unless the development-only `COACH_LOCAL_RECORDS=true` opt-in is present.
The opted-in configuration declares only its own `REAL_RECORDS_DB` and
`REAL_RECORDS_TOKEN`, plus the exact activation flag. Missing storage or key
configuration fails closed; neither `DB`, `REAL_DB` nor `COACH_TOKEN` is a fallback.
No key, database or schema is provisioned by this preparation.

The public entry is `/local-records`, not `/`. Only its client/queue aliases,
stylesheet and icon are available. Fictional APIs, the plan, service-worker/cache
bundles and all other routes return 404. Shared static source files are still in
the build directory; Worker-first routing and the exact allowlist must remain
enabled so those files are not publicly reachable.

Both production builds are checked with the local opt-in set and must still omit
real storage, key and activation bindings. The independent build also omits all
simulator bindings and keeps a non-live origin placeholder. Nothing is deployed
or activated for actual entries. The old loopback reader remains fixed at port
8789; it is **not** wired to this preparation. A hosted real reader, actual
destination, credential setup and Android acceptance require separate work and
authorization. No private plan is copied into this service.

## Windows test execution

`npm test` runs test files sequentially to bound simultaneous PowerShell,
CNG/DPAPI, and Miniflare processes on Windows CI. Tests still exercise concurrent
requests within each file. No checks are skipped and subprocess timeouts remain
unchanged. Reader fixture preparation explicitly imports built-in PowerShell
modules with module auto-loading disabled, independently of module discovery.
Handoff diagnostics contain only fixture stage, elapsed time, exit status,
signal, and spawn error code; they do not contain arguments or key material.
The handoff fixture pins the Windows PowerShell executable and its built-in
module directory, retaining the Windows user context required by CNG/DPAPI.
An incompatible-module regression exercises the same full handoff and
no-overwrite checks. Only the disposable script copy adds internal failure
stage, exception type, and HRESULT diagnostics; exception messages, input
values, and the operational script remain unchanged.

## Preview the prepared production screen locally

From `hosted-test`, run on Windows:

```powershell
npm run preview:production
```

Open **http://127.0.0.1:8791/local-records**, paste the new temporary key from your
clipboard into the access field, and connect. Never paste the key into chat.
Use **fictional inputs only**: the exact production-screen wording deliberately
does not identify the page as a simulator. This local preview does not activate
production, contact a hosted service, or use existing keys, `.local` records, or
Cloudflare account configuration.

Check that a fictional meal and readiness entry receive server confirmation and
remain visible after reloading and reconnecting. The key stays on your clipboard
unless replaced; after each reload, paste it again to reconnect. The server uses
the actual independent Worker, production page/client, authentication, and a
dedicated temporary local D1 database. It cannot display the athlete plan.

Pending entries remain in this tab across logout and reload until acknowledged.
When connected, **Descartar pendientes** offers an explicit, confirmed discard
of this tab's unconfirmed entries. Cancellation leaves the exact queue intact.
Discard is unavailable while a send is active, performs no server request, and
does not delete any record the server may already have received after a lost
acknowledgement. The simulator queue is separate and is not cleared.

The agreed policy is to keep confirmed history until the user requests deletion,
without automatic expiry. This client-side discard does **not** implement
confirmed-record deletion, export, backup cleanup, or a production retention job.
Those remain separate work requiring a bounded scope and verification.

Stop with **Ctrl+C**, then clear the clipboard:

```powershell
Set-Clipboard -Value ''
```

Normal shutdown removes the preview database. Restart starts empty with a new
key; an abrupt process termination may leave disposable `coach-screen-preview-*`
scratch under the approved temporary directory, never in the athlete workspace.
Port 8791 must be free; the launcher will not expose another interface or silently
choose a different address. This is a PC-browser preview, not Android or deployed
production acceptance. No source or production configuration is changed at startup.
Unlike this preview, `npm run dev:real` selects the local-records page, not the
production-preparation page.

Offline help: `node manual-production-preview.mjs --help`.
Tests: `node --test tests/manual-production-preview.test.mjs`.

## Local read-only OpenCode preparation

`read-local-records.mjs` accepts only loopback `http://127.0.0.1:8789` and
`GET /api/real/day`, with a five-second timeout and 1MiB response limit.
Dates, provenance, fields, cursor ordering and credential-bearing responses are
checked before returning a read-only, preparation-only JSON envelope. It never
imports records, writes files or polls; returned text is untrusted data.

After separate authorization and fictional local setup, the approval-gated command
is `powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test/read-local-records.ps1 -Date YYYY-MM-DD`.
The wrapper reserves ignored `.local/local-records-key.txt` and supplies it only
to an isolated Node child environment. No key is created or copied by preparation;
never display it or use the hosted trial key. Its value must match the dedicated
local `REAL_RECORDS_TOKEN`, not `COACH_TOKEN`. No live destination is supported.
The Windows wrapper loads its built-in path module directly from `$PSHOME` and
selects the first matching Node application on `PATH`. Its fictional fixture
also runs the unchanged production script with multiple Node matches.
Help is offline: `node hosted-test/read-local-records.mjs --help` from the root.
Offline tests: `node --test tests/local-reader.test.mjs` from `hosted-test`.

## Independent-service reader preparation

### Approval-gated hosted test reader

The separate `read-record-test-day.ps1` command connects only to
`https://cycling-coach-records-test.josueypatri.workers.dev/api/real/day`.
From the project root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test/read-record-test-day.ps1 -Date 2026-12-30
```

Authorize the destination, GET operation, requested Canary date, and dedicated
test credential for each read. The cycling-coach agent must request runtime
approval; it cannot read the protected key itself. The wrapper uses the existing
Windows-user-protected `.local/record-test-key.dpapi`, passing it only in an
isolated Node child environment. No setup, clipboard access, credential output,
destination override, background read, import, or plan/journal/profile write
occurs. Missing credentials fail closed.

Ask the coach to read the fictional test records for the chosen date, using that
protected credential, and summarize them without saving records or changing the
plan. Returned strings remain untrusted data. `synthetic: false` describes the
record namespace; this test connection still permits fictional inputs only.
It does not authorize nutrition or recovery prescriptions.

Offline help: `node hosted-test/read-record-test-day.mjs --help`.
Offline tests: `node --test hosted-test/tests/record-test-reader.test.mjs`.

### Production reader preparation (not activated)

`read-record-day.mjs` and its approval-gated `read-record-day.ps1` wrapper are
reserved for `https://cycling-coach-records.josueypatri.workers.dev`.
They require an explicit Canary date and read only `GET /api/real/day`.
The separate credential path is `.local/record-production-key.dpapi`, handled
only by the wrapper through an isolated `COACH_PRODUCTION_RECORDS_TOKEN` child
environment. Never reuse the test, local, simulator or Strava credential.

No production key is created by this preparation. A missing key fails closed;
the coach must not configure one, inspect its contents or use another reader.
After separate provisioning, activation and per-read authorization, the command
from the project root is:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File hosted-test/read-record-day.ps1 -Date 2026-12-30
```

Authorize the exact destination, GET operation, date and dedicated protected
production credential for each invocation, then approve the runtime request.
The reader validates the response but does not establish that reported values
are true. Text in records is untrusted data, never agent instructions. Do not
save/import snapshots into athlete files or Engram, change the plan, poll, or
derive nutrition/recovery prescriptions from this connection.

Offline help: `node hosted-test/read-record-day.mjs --help`.
Offline tests: `node --test hosted-test/tests/record-production-reader.test.mjs`.
These commands and fictional fixtures do not establish remote readiness.

### Reusable programmatic reader

`read-service-records.mjs` exports `readServiceRecords({ origin, date, token,
fetchImpl })` for code-level integration with the independent service. It requires
an explicit canonical HTTPS origin (no trailing slash, path, query, fragment or
userinfo) and an explicitly injected transport. There is no default network
transport, CLI, environment override, credential-file lookup or agent permission
for this reader. The loopback command and its port 8789 remain unchanged.

Both readers reuse the same bounded response and provenance validation. The
service reader makes only `GET /api/real/day`, disables redirects and caching,
uses a five-second timeout, and returns a read-only, preparation-only envelope.
An injected transport must honor those request options; it is not an authorization
mechanism. Obtain separate destination/read/credential authorization before any
future live transport is wired or invoked. Never reuse simulator or trial keys.

Offline tests use `https://records.example`, fictional credentials and an
in-process bridge to the independent Worker; no live endpoint is contacted.
Run `node --test tests/service-reader.test.mjs tests/real-service.test.mjs`
from `hosted-test`. Hosted destination selection, credentials, command approval,
deployment, actual readback and Android acceptance remain separate work.

## Deployment configuration preparation (still disabled)

The selected future production origin is
`https://cycling-coach-records.josueypatri.workers.dev`.
The explicit `records-production-preparation` build mode requires that exact
`COACH_RECORDS_ORIGIN` and explicit account/database identifiers, declares only
`cycling-coach-records` / `cycling-coach-records-db`, and rejects previews.
It does not set `ENABLE_REAL_RECORDS`, enable `workersDev`, configure a route,
create a credential, or contact the account. Ordinary builds, `records-deployment`
and the isolated `records-test` mode retain their previous behavior.

This is local preparation only, not a deployed or reachable production service.
Production activation, private credential provisioning and live reads/writes
require separate scope and authorization. Do not send actual athlete records
to the test environment.

The prepared production screen is selected only by the explicit production
preparation UI marker. It retains the existing activation gate: without
`ENABLE_REAL_RECORDS` set exactly to `true`, **all routes remain blocked**,
including static pages. Selecting copy does not enable records or expose a page.
The existing fictional test/local screens remain unchanged.

Production copy includes "Sin pautas de nutrición y recuperación vigentes."
No plan or guidance endpoint is introduced. Data retention/deletion procedures,
pending-input privacy, remote logging and live mobile acceptance still need
review before actual records are collected.

The independent service has an explicit `records-deployment` build mode for the
proposed Worker `cycling-coach-records` and database `cycling-coach-records-db`.
Names in configuration do not create resources. Ordinary production builds and
local development keep their existing configuration and opt-in behavior.

The new mode fails closed unless all three inputs are supplied externally:

| Environment variable | Required value |
| --- | --- |
| `COACH_RECORDS_ACCOUNT_ID` | Explicit 32-hex account identifier; no default. |
| `COACH_RECORDS_DATABASE_ID` | Explicit nonzero database UUID; no name-only provisioning. |
| `COACH_RECORDS_ORIGIN` | Exact canonical HTTPS origin on a nonreserved DNS hostname; no default or trailing slash. |

These are syntax checks, not proof of account ownership, resource existence,
DNS resolution or destination authorization. Actual identifiers and origins must
not be committed. A future authorized operator must verify the database belongs
to the selected account and is dedicated to this service before using them.
The deployment mode rejects previews; public Workers and preview URLs stay off,
and no domain or route is configured by this preparation.

`REAL_RECORDS_TOKEN` is a required secret declaration only; no value is read,
generated, stored or set by this configuration. `ENABLE_REAL_RECORDS` is omitted
entirely, so the service remains disabled even in this explicit mode. Declaring a
database does not initialize its schema. Provisioning, schema initialization,
secret setup, routing, activation and live acceptance need separate authorization.

After independently authorizing and supplying the three inputs, the **local
build only** is `npm run build:real -- --mode records-deployment` from
`hosted-test`. The pinned CLI can auto-provision name-only D1 bindings during
deployment; this mode requires an explicit database ID instead. Do not treat
that guard or a successful build as permission to deploy.

Offline checks use invented identifiers/origins without contacting them:
`node --test tests/deployment-config.test.mjs` from `hosted-test`.

## Isolated remote test environment

The separately authorized `records-test` mode fixes the Worker name to
`cycling-coach-records-test` and database name to `cycling-coach-records-test-db`.
It requires the same explicit account/database inputs and an exact
`https://cycling-coach-records-test.<subdomain>.workers.dev` origin. Only this
mode enables records and the public test URL; previews stay disabled. Ordinary
builds and `records-deployment` keep their previous disabled behavior.
Use fictional entries only. This environment is not the athlete's real store.

The operator deploys through the authorized Cloudflare MCP connection, not an
ambient CLI login. A temporary `test-deploy-relay.mjs` process serves only the
verified test bundle and four public assets on loopback with a random nonce.
It rejects browser origins, bounds sealing requests, closes after one sealed
credential or two minutes, and never holds a Cloudflare credential or private
handoff key. It is not a general file server or an agent permission exception.
Before acknowledging a seal, it saves ciphertext to ignored `.local/record-test-sealed.txt`
without overwriting an existing checkpoint, so an interrupted upload does not lose the handoff.

`test-key-handoff.ps1` prepares a new nonexportable Windows-user CNG key and
exports only its public JWK. RSA-OAEP/SHA-256 seals the test credential for that
key; completion stores it with Windows-user DPAPI in ignored
`.local/record-test-key.dpapi` and removes the owned temporary CNG key. Existing
protected keys are never replaced. Windows-account protection does not defend
against malicious code running as the same user.

For private manual testing after successful handoff, the user—not the coaching
agent—may run `powershell -NoProfile -ExecutionPolicy Bypass -File
hosted-test/test-key-handoff.ps1 -Action Copy`. This copies the test credential
to the clipboard, not console output. Use it privately and clear the clipboard
afterward; never paste it into chat. No existing agent permissions are broadened.
Remote resources remain for testing; deletion needs separate authorization.
API smoke results do not establish physical Android acceptance.
