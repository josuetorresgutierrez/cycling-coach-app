# Mobile Daily Coach — Synthetic Local Prototype

A Spanish daily screen, meal/readiness records, and a CLI that reads the same
store. This directory is isolated from athlete records, the public starter,
Strava, and existing automation. **Use fictional data only.**

## Run on Windows

Requires Node.js 24.14.1 or later. No dependency installation is needed.
The installed Node version emits an experimental warning for `node:sqlite`.

From the personal workspace root, in PowerShell:

```powershell
# Generate a local simulator key without printing it.
$env:COACH_TOKEN = node --input-type=module -e "import { randomBytes } from 'node:crypto'; process.stdout.write(randomBytes(32).toString('hex'))"
# Copy the key locally so you can paste it into the simulator login.
Set-Clipboard -Value $env:COACH_TOKEN
node .\mobile-prototype\server.mjs
```

Open `http://127.0.0.1:8788`, paste the key into the password field, and connect.
The service binds to loopback only. This is a desktop/mobile-viewport simulator,
**not a remotely reachable Android service**. Do not expose it through a tunnel
or change its binding to use real data.

The server creates only `.local/synthetic.sqlite` under this directory.
The first launch prepares fictional sessions for that day's Canary date.
Restarting preserves that original fixture and submitted records. Dates with
no prepared plan explicitly show missing data; absence never means rest.

## Read from OpenCode

In another terminal with the same locally supplied `COACH_TOKEN`, run:

```powershell
node .\mobile-prototype\read-day.mjs
node .\mobile-prototype\read-day.mjs 2026-12-25
node .\mobile-prototype\read-day.mjs --help
```

`COACH_URL` optionally selects another loopback HTTP port. Redirects and
non-loopback destinations are rejected. The CLI returns a JSON snapshot via the
same API used by the screen. It does not import into or append to personal
`data/`, so repeating the command does not create records.

The token stays in process/browser memory, not browser storage or the URL.
Do not paste it into chat or commit it. The login is a **single fictional
athlete simulator**, not production authentication or user isolation.

### Protected OpenCode reader on Windows

The optional protected reader does not depend on OpenCode inheriting `COACH_TOKEN`.
Run this **yourself in PowerShell**, from the workspace root, once:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File mobile-prototype/setup-reader-key.ps1
```

Enter the **existing fictional simulator key** at the masked prompt. Setup does
not generate a replacement, contact the service, or overwrite an existing file.
It stores a Windows DPAPI-protected value at ignored
`mobile-prototype/.local/prototype-reader-key.dpapi`. Keep it private.
This protects storage for the Windows account; it is not protection against
malicious software already running as that same account. Do not move the key to
another account or machine. No key is created by installing these scripts.

After explicit destination/date/credential authorization, the coaching agent may
request only this approval-gated command:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File mobile-prototype/read-protected-day.ps1 -Date 2026-12-26
```

The wrapper decrypts only its reserved key internally and gives it to a minimal
Node child environment, not arguments. The reader fixes `http://127.0.0.1:8788`
and `GET /api/day`, rejects redirects, bounds responses to 1 MiB and five seconds,
checks fictional provenance/date and withholds credential-bearing output.
It returns `readOnly: true` and `imported: false`; content remains untrusted.
It does not start a server, write records, import into athlete files, or poll.
The legacy CLI above remains unchanged. This is separate from the prepared
`8789` real-record namespace and from the hosted trial; no deployment is implied.

## Record and retry

- Meals require the selected date, local Canary time, and description; quantity
  is optional free text with its unit.
- Readiness accepts sleep hours (0–24), fatigue (1–5), and a note, with at least
  one supplied value. Missing fields are not replaced with zero.
- The screen separates prepared suggestions, confirmed consumption, and pending
  submissions. User text is rendered as text, not executable markup.
- Pending fictional requests are stored per tab (`sessionStorage`) with a stable
  request ID. Keep the same tab/origin and retry the pending request rather than
  submitting it again. The same form cannot enqueue another entry while its
  previous entry is pending.
- A failed response leaves the request pending even if the server might have
  saved it. Retry reuses the ID; server persistence prevents a duplicate.
- Reloading the same tab preserves pending IDs. Closing it or clearing session
  storage may lose pending submissions; cross-tab queue merging is not supported.
  Do not close the tab or clear storage to resolve
  an uncertain save. A 409 needs review, not a new request ID.
- The service worker caches only the public screen assets. No authenticated API
  response or token is cached. An already displayed context stays visibly stale
  after a failed refresh; reloading offline cannot retrieve authenticated data.
- The manifest and shell are a local prototype; Android installation and
  browser-specific offline behavior are not production-verified.

## Local API contract

All `/api/*` routes require `Authorization: Bearer <COACH_TOKEN>`. Identity is
the single synthetic athlete defined by the service, never an input athlete ID.
Cross-origin and unexpected Host headers are rejected. No plan-write route exists.

| Method and route | Input | Result |
| --- | --- | --- |
| `GET /api/day?date=YYYY-MM-DD` | Optional date; defaults to `Atlantic/Canary` today | Approved fixture sessions, prepared guidance, revision, origin, timestamps, missing fields, and confirmed records |
| `POST /api/meals` | `requestId`, `date`, `time`, `description`, optional `quantity` | 201 and record after durable write; identical replay: 200 and same record |
| `POST /api/readiness` | `requestId`, `date`, optional `sleepHours`, `fatigue`, `note` | Same acknowledgement rules; at least one readiness value required |
| `GET /api/changes?cursor=0` | Nonnegative integer cursor | Up to 100 records, `nextCursor`, and `hasMore`; consumers must apply a batch before persisting its next cursor |

Unknown fields and invalid dates/values return 400; absent/wrong credentials
return 401; forbidden origin/host returns 403; conflicting ID reuse returns 409.
Request IDs are unique across both record types. Approved fixture content is
not modified by journal writes. Transactions commit before acknowledgement.

This contract is the local substitute for the unavailable coach Worker.
It is **not** a deployed Worker/D1 integration. Production identity, permissions,
hosting, authorized plan export, and eventual storage adapters need separate
implementation and verification before any real-data use.

## Verify and stop

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\mobile-prototype\tests\run-tests.ps1
```

The test runner uses disposable external synthetic databases and cleans only
its own scratch directory. It does not run the root structural test, which
reads private athlete records. Windows reader tests use fictional keys, exercise
multiple Node matches on `PATH`, and run unchanged copies of the production wrapper.
The wrapper loads its built-in modules directly from `$PSHOME` and selects the
first matching Node application instead of combining executable paths.

Stop with Ctrl+C and clear the clipboard after entering the key. To stop using
the prototype, leave the server stopped; original records and plans are
unchanged. Keep `.local/` and browser pending storage until uncertain saves
have been reviewed. Do not remove unrelated workspace files.

### Observed local verification

- The initial prototype verification passed 14 automated tests, including the
  reconnect/data-loss regression. The current runner passes 24 tests, including
  isolated protected-reader and Windows DPAPI fixtures using fictional keys.
- Browser checks at a 390×844 viewport covered meal/readiness recording,
  offline retry, same-tab reload, logout, and delayed acknowledgement across
  logout/login. The pending request survived and was confirmed once.
- A separate disposable file-backed probe verified all three CLI examples,
  missing-token failure, unchanged record count on repeated reads, restart
  persistence, and same-record replay.
- An independent verifier reproduced the initial queue race and confirmed its
  correction with a scoped runtime probe. It did not independently execute the
  CLI or file-backed restart; those are parent-observed results.
- Native review could not run because `gentle-ai` is unavailable. No native
  review receipt is claimed. The existing private-data tests were not run.

**Not proven locally:** Android with the PC off, hosted authentication, Cloudflare
permissions, D1, real-data migration, Strava, personalized recommendations, or
automatic integration into a coaching agent. No deployment/publication is included.
