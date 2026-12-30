# Dogfood evidence and keeping the Lab current

The Lab's CI checks application behavior without provider keys or billable
calls. Live provider runs of the application remain local and require the
operator to submit them. Two workflows outside the application do call providers:
the owner-approved `harness-bench.yml`, and `prism-ts-providers.yml` below.
Neither a green build nor agents agreeing establishes alignment or safety.

## What runs

`tests.yml` and `build.yml` run on pull requests, main pushes, manual dispatch,
and daily schedules. Both have `locked` and `current` lanes:

- PHP installs the application lock against fresh sibling `main` checkouts.
  The current lane also resolves the latest versions allowed by Composer.
  Every path checkout comes from `composer.json`; adding a satellite cannot
  silently omit it from CI. This includes ACP.
  First-party packages installed from Packagist are compared with its current
  stable releases too, including the pinned workflow engine.
  Before checkout or installation, the current PHP lane also compares every
  explicit `dev-main as X.Y.Z` path label with the latest stable release from
  uncached Packagist. A label below that release fails CI even when the sibling
  source itself is current. Child dependency floors remain authoritative.
  Ahead-of-release aliases remain allowed for testing unpublished sibling main;
  the result reports `ahead: true` and prints a notice so they stay visible.
  The noncanonical PHP ACP path's exact stable pin is also checked against the
  latest stable release; stale and unpublished pins fail. Its current-source
  lane still uses the explicit development alias.
- The frontend installs the npm lock, then the current lane resolves allowed
  updates. It also compares every direct first-party npm package with the
  uncached registry. A release outside the current constraint fails currency
  rather than being silently ignored. Dependabot groups first-party npm
  upgrades into reviewable pull requests.
- Both run their dependency audit. PHP runs the full suite and the explicit,
  nonempty `dogfood` group. The frontend typechecks, checks provider displays,
  exercises the native Human+ form bridge, runs Chromium against the actual application entry and pages, and builds
  both client and SSR bundles.
- Factcheck uses the current shared checker and trust rubric from prism-parity.
  The rubric checks the quality of the shared security corpora; it does not
  certify this application's live provider behavior.

PHP artifacts include the Lab SHA, every sibling SHA and dirty state, both lock
hashes, and the resolved Composer lock. Frontend artifacts include its resolved
npm lock. These identify what passed. Path aliases in Composer are constraint
compatibility labels, not proof of the published release installed by a user.
These jobs exercise source checkouts, not downloaded release archives.

### Human approval and native work authority

The owner is an existing human account selected by `LAB_OWNER_USER_ID`; there
is no account-provisioning fallback. Signing in identifies that person and
grants no spending permission. Each paid action requires a frozen request,
explicit approval and GO, followed by a one-time launch and bound business
work. The logical $5 allocation survives logout and cookie rotation. This
allocation is permission accounting, not enforcement of a provider invoice
limit. Revoking unused GO releases that reservation; a consumed run retains
its allocation. Paid remote agent requests remain refused where the remote
authority contract is not implemented.

Both frontend lanes run the real approval, login, delegated-report,
conversation and allocation controls in an intercepted Chromium fixture.
They exercise denied and accepted synthetic requests, exact frozen inputs,
one-time references and the installed native agent consent/payment fences.
The form suite retains click, Enter and non-submit controls, completing all
three approval phases before any paid POST. Browser fixtures model an owner
session; native authentication, CSRF, database claims and competing workers
are tested separately in PHP. No browser fixture establishes live provider
or remote agent acceptance.

PHPUnit forces SQLite in both environment and server variables. The permanent
database reach-guard suite refuses non-test connections before PDO. Native
multi-process ACP tests use a marked, throwaway SQLite file shared only by
their own hosts and workers, with an explicit minimal child environment and
an empty private dotenv. They verify the actual database identity before
migration or work. They never use the Lab/Sandbox workspace Postgres database.
Native process fixtures close the local telemetry exporter before boot and
generation, verify its closure in each child, and clean up only their marked
owned paths.

### Model listings and prices

The Models page uses provider listings through the installed Prism package,
caches each result for ten minutes and provides an explicit refresh. Missing
credentials, unsupported listing methods and failed requests remain visible
as provider notices with no fallback model rows. Failed listings are cached
for sixty seconds. Authentication or access rejection (401/403) has its own
fixed notice directing the operator to update Lab credentials or permissions;
provider bodies, URLs and keys are never displayed. An unsupported notice means
the installed package lacks that listing implementation, not that the provider
has no API. Saved choices survive an unavailable provider; saving
changes only providers whose listing succeeded. A withdrawn saved model is
shown disabled until explicitly removed, and cannot start a benchmark.
Replicate's public catalogue
is labelled as such. Returned names and IDs are untrusted text, never HTML or
evidence of a model's capability. New models are disabled until selected;
withdrawn models are removed from the effective allow-list, including defaults.
Their saved selection is preserved separately from that effective permission.

Prices are dated USD list rates per million tokens, joined by exact model IDs.
Unknown rates remain visible. OpenAI standard text-token prices include explicit
context tiers and the provider's 30-minute and 12-hour cache-write durations.
Snapshot IDs receive a rate only when an official model page explicitly names
that default snapshot; other historical dates are not inferred from an alias.
Mixed-modality, audio, image, video, embedding and other non-text units remain
unknown in this text-token view. Anthropic cache writes retain their distinct
5-minute and 1-hour durations and Haiku's two context tiers. The dated Opus 4.5
and Sonnet 4.5 entries cite their own official model pages. Rates older than
thirty days, or past an explicitly dated promotion, show a checking notice.
Dated legacy/deprecated labels cite the providers' model pages separately
from prices. They do not change the operator's permissions or default IDs.
Incidental commentary and scoring choose by numeric input price among the
operator's permitted, priced models. Refresh does not write the saved policy.
Scoring can release its job every two minutes for up to thirty minutes only
when a permitted, priced provider's listing is temporarily unreachable and
before any inference has been sent. Missing configuration, unsupported listing,
authentication/access rejection, operator choices and exhausted retries show
a specific reason without retrying.
An actual model call is never automatically repeated. Existing lane activities
hold the visible reasons and a durable marker written before judging starts,
so an interrupted worker cannot silently repeat an uncertain inference delivery.
Reasons appear with results; no migration is required. Commentary
remains incidental and does not retry.

Native PHP fixtures exercise discovery, caching, privacy, pricing and policy.
They also compare a committed browser golden with actual Laravel/Inertia props.
After the real client/SSR build, `npm run test:models-ui` drives that production
client in desktop and mobile Chromium against the generated props. Every
request, including Save and Refresh, is intercepted. It checks withdrawn and
new models, controlled Fancy inputs, explicit withdrawn-model removal,
outage/save/recovery, long-ID saves, dates, lifecycle badges, prices, stale/unavailable notices,
untrusted text and horizontal overflow, and records screenshots plus build,
source and lock hashes. These CI controls make no provider calls and do not
establish live account availability or inference readiness.

Provider panels start collapsed, with model-bearing providers first. Priced or
selected models appear before the expandable count of other unknown prices.
The ID filter and provider jump navigate without saving or changing permissions;
unconfigured providers use compact rows, while failures and unavailable saved
choices stay expanded. The native synthetic scale fixture contains 142 OpenAI
rows built from the public price entries and invented future IDs, rather than
an operator's live account roster. Both browser sizes exercise it along with
the normal, refreshed, outage, recovery, stale and authentication states.

### First-party prerelease ranges in the local Lab

The Lab is never deployed or published. Its `agent-integrations` constraint in
`package.json` admits every 0.x release from a stated minimum up. The locked lane
keeps the reviewed distribution recorded in `package-lock.json`, while the
current lane installs the newest first-party 0.x release and actually exercises
it. A new minor is a reason to test its behavior, rather than repeatedly
changing a caret range before the preceding PR can land.
Version 1.0 remains outside this range and requires a separate review.

This policy is specific to the first-party package with observed release churn.
Other package constraints, every third-party constraint and the uncached
currency gate are unchanged. The reviewed lock stays reproducible; broad
dogfood ranges are not a recommendation for deployed applications or published
packages.

`npm run test:ui` runs the provider display checks and
`scripts/test-human-plus-bridge.mjs` in both frontend lanes. The native controls
exercise the Lab's one-form call shape, controlled writes and refusal, human
confirmation, owner isolation, replacement/disposal, deferred host acceptance,
late rejection and partial bulk writes. They allow additional tools while
requiring the existing call shapes to keep working. A behavior regression fails
CI even when package currency passes. These are synthetic, in-process controls
without a relay, credentials or billable calls; they do not establish external
session acceptance or coverage of every upstream API.

### Browser installation and cache evidence

The frontend job has a 20-minute bound. The earlier 10-minute bound expired
twice during Chromium's system dependency installation; one measured attempt
spent 9 minutes 42 seconds there and never reached the browser, render or build
checks. Ubuntu reported 25.9 MB of package archives and 79.5 MB of installed
space. The added margin covers installation plus the existing assertions.

Chromium system dependencies install in their own step with a 12-minute bound
and a clear failure message. Browser installation follows separately with a
5-minute bound. Both must succeed before the unchanged browser tests, renderer
control and builds run. The browser cache does not replace system dependency
installation or skip any assertion.

The Azure apt mirror also stalled during a warm-cache control, so this step
selects Ubuntu's upstream archive in the disposable runner's mirror list.
Ubuntu channels and package signature verification stay enabled. A missing
expected mirror list fails explicitly so a runner-image change is investigated.

Only `~/.cache/ms-playwright` is cached, under an exact operating-system and
Playwright-version key with no fallback keys. The version comes from the lane's
resolved `package-lock.json` and must match the installed `playwright-core`.
`playwright-cache-evidence.json` records that version and the exact cache-hit
result alongside the existing lock and render artifacts. Validate the cache
with successful cold-cache and warm-cache runs on the same reviewed commit;
a restored cache alone does not prove browser behavior.

### Every committed lock is audited

`npm run audit:locks` discovers every Git-tracked `package-lock.json` and
`composer.lock`, including nested runtimes. It audits lock data without
installing packages or running lifecycle scripts, checks dev dependencies too,
and records each path, SHA256 and result in `lock-audit-evidence.json`. The PHP
CI lanes run it before installation. Empty inventory, missing tools, invalid
evidence and registry failures fail the gate; a failing lock does not skip the
remaining audits. All severities are checked. Current-resolution lanes retain
their separate audits after resolving updates.

The isolated Remotion runtime pins exact versions in
`tools/remotion-runtime/package.json`; its own `package-lock.json` records what
is installed. The published Studio parent resolves a patched Zod, so the
temporary exception for `GHSA-mrhx-c7xc-m3w5` has been deleted from
`scripts/lock-audit-exceptions.json`, and Zod needs no waiver, dependency
override or downgrade. The runtime does override `semver` with a patched
release, because its parents pin a vulnerable one; the `//overrides` note in the
same `package.json` names the advisory and says when to remove it. Every-lock
audits remain mandatory, and the existing registry/expiry controls continue to
test that a future exception cannot outlive a published fix.

Both frontend CI lanes install the isolated renderer with `--ignore-scripts`,
render an owned 30-frame control, and inspect its H.264 artifact with ffprobe.
This needs no database, provider credentials or model requests. The receipt
records the artifact and runtime-lock hashes. Locally, run
`npm ci --prefix tools/remotion-runtime --ignore-scripts` followed by
`npm run test:remotion-runtime`. On Windows, `PRISM_AUDIT_COMPOSER_PHAR` may name
the absolute Composer PHAR and `PRISM_AUDIT_PHP_BINARY` its PHP executable for
the every-lock audit when Composer is not on PATH.

### TypeScript ACP (`prism-acp-ts`) source coverage

`/lab/accounts` loads the built `@particle-academy/prism-acp` from the sibling
working tree (`../prism-acp-ts/dist/index.js`, `config/acp.php`). The `acp.yml`
source lane clones `Particle-Academy/prism-acp-ts` from `main`
(`dogfood-dependencies.mjs --checkout-npm`), checks it against the org dependency
policy, installs it from its own lock without lifecycle scripts and builds it
(`--build-npm`). `scripts/claude-accounts-real.test.mjs` then loads that real
build, not the `fake-prism-acp.mjs` stand-in, and drives `readRateLimits`,
`describe`, `prepare` and `shared` against a fake Claude CLI
(`tests/fixtures/claude-accounts/fake-claude-cli.mjs`) in temp directories. No
real CLI, account directory or credential is used. The evidence artifact
records the clone's SHA under `npm_siblings`.

`scripts/claude-permission-prompts-real.test.mjs` loads the same build and runs
the real Claude CLI, 2.1.310 and 2.1.354, installed without lifecycle scripts. A
person's yes or no has to decide whether a command runs, and each case is judged
by the file the command writes, not by a message. The CLI talks to a model inside
the test on 127.0.0.1 with a fixture key, so no account or secret is used. To run
it locally, set `LAB_CLAUDE_CLI` to the CLI's executable. A missing CLI fails.

A candidate draft PR can pin any sibling, Composer or npm, in
`dogfood-candidate-pins.json`:
`{ "<sibling>": { "branch": "<branch>", "sha": "<40-hex commit>" } }`. The clone
must be at exactly that commit, or the checkout fails. A pin that names an
unknown sibling or is malformed also fails. The file does not exist on `main`.

### Python ACP (`prism-acp-py`) candidate coverage

`acp.yml` also runs `ACP (python, source)` on a Windows runner, because
`prism-ai-acp` starts providers only where it can hold a Job Object. The job
checks out `Particle-Academy/prism-acp-py` at its candidate pin on a pull
request (`dogfood-candidate-pins.json`), or at `main` on any other event. It
checks the tree against the org dependency policy and verifies the commit
(`--verify-port`). It builds a wheel (`--pack-port`) and installs that file into
a throwaway venv (`--install-port`). `tests/acp-ports/py/scenario.py` then acts
as an ACP client, written from the protocol. It talks to
`tests/acp-ports/py/lab-acp-host.py`, which is the package's documented
embedding (`serve`, `AcpAgent`, `ClaudeDriver` / `CodexDriver`, `for_session`).
The only CLIs that run are the Lab's fakes, `fake-claude.py` and
`fake-codex.py`. They report what they received as the turn's answer, before
the result frame. There are no secrets, tokens or model calls, and the network
is blocked.

Each check reads only output: the ACP wire, what a fake CLI received, the
host's record of what the package reported, and the operating system's own
answer about a pid. For each provider, the checks cover:

- **Credentials.** The host plants canary values under credential names in
  several spellings: lower-case, mixed-case, dotless i, padded, zero-width and
  full-width. It also plants them under host-only secrets, and allow-lists the
  spellings that a case-insensitive Windows environment treats as the
  credential. No canary may reach the CLI.
- **Claude permissions.** These run under wildcard prompts. The person must be
  asked exactly once per tool call, including for a padded tool name, a
  homoglyph tool name and a future tool. The tool runs only for an explicit
  `allow_once`. These answers must all block it: `reject_once`, cancelled, an
  option that was never offered, a re-cased, padded or zero-width `allow_once`,
  a JSON-RPC error, and a malformed answer. "Blocks" uses Claude's own rule:
  exit 2, or exit 0 with a deny decision.
- **Codex approvals.** Codex must hear `accept` only for the offered allow. A
  forged, re-cased or never-offered allow, a cancellation or an error must not
  allow anything. When the provider offers no allow, the client must be offered
  none.
- **The plan gate.** A plan of 300 steps or a step of 1,025 characters is not
  sent. Nothing `plan_update`-shaped reaches a client that did not advertise
  plan updates. A three-step plan does arrive.
- **Output caps.** A CLI line over 64,000,000 bytes and an unparseable line are
  reported to the host. Their content reaches neither the wire nor the host's
  reports, and the turn after them still ends.
- **Models.** A flag-shaped model and a terminal escape in a model name never
  reach the client.
- **Stop.** A grandchild that asks to break away from the job is started. The
  package's `StopVerdict` must claim an observed, empty tree, and the OS must
  agree that the provider and the grandchild are gone.

`scripts/acp-py-release.json` records the published release: the exact version
and the sha256 of the wheel. It holds nulls while `prism-ai-acp` is
unpublished. In that state, `--port-release` prints `published=false` and the
matrix holds only the source lane. Recording a release adds
`ACP (python, published)`. That lane installs the release from PyPI with
`--require-hashes` (`--install-port-release`) and runs the same scenario.

### prism-ts against the real providers

`prism-ts-providers.yml` proves a `@particle-academy/prism` (prism-ts) release
candidate before it is published. To pin one, a draft candidate PR adds
`dogfood-candidate-pins.json` with
`{ "prism-ts": { "branch": "<branch>", "sha": "<40-hex commit>" } }`; the commit
must be that branch's tip. Without a pin, and on every dispatch, it builds
prism-ts `main`.

`pack` checks the candidate against the org dependency policy, then runs
`npm ci`, `npm run build` and `npm pack` (`dogfood-dependencies.mjs --pack-port
prism-ts`). The tarball is the thing under test: `loopback` and `live` each
install that file into a throwaway consumer project (`--install-port prism-ts`)
and run `tests/prism-ts-providers/scenario.mjs`, which uses the package's public
exports only. For Anthropic (`claude-haiku-5-5`) and OpenAI Responses
(`gpt-6-luna`), over text and over stream, the model must call a local `add`
tool. The call is answered, the history is persisted with `toObject()` and
`messageFromObject()` keeping `additionalContent`, and the history is replayed
in a new request. That request must return HTTP 200 and the sum. The text cases
store the provider content without its tool calls, as the package stores a
turn's replay state (G-416). The OpenAI stream case is a call with no result id
(G-432). First, a control per provider gives the package a tool result with no
call. The package must refuse it with `unresolved_tool_result`, and no request
may be sent. On loopback the same result is then sent past the package, and the
fake must refuse it with a 400.

A network guard is installed before the package is loaded. It limits `fetch` to
the allowed origins and, below every client, sockets to the host and port of
those origins. The scenario first proves that the guard stops `fetch`,
`node:http`, `node:https`, `node:net` and the package's own `fetchPublic()`.

`loopback` runs against `tests/prism-ts-providers/fake-providers.mjs`, which
refuses an unpaired call or result the way the providers do; it needs no key and
no network. `live` runs against `api.anthropic.com` and `api.openai.com` with the
`ANTHROPIC_API_KEY_BENCH` and `OPENAI_API_KEY_BENCH` repository secrets, which
are set only on the step that runs the scenario. It fails if either secret is
missing. A pull request from a fork gets no keys and does not run it. A later
step refuses to upload output that contains a key. It runs on a pull request
that changes the lane or its pins, and on dispatch from `main`. `prism-ts
providers` passes only when the candidate packed and both lanes passed.

### PHP ACP source and release coverage

PHP ACP is public at `Particle-Academy/prism-acp`, with the first stable release
`v0.1.1` at `a3edf05d07b0cbc81b8cbb1d714fd4cc71dd04dc`.
The reviewed version, tag and source SHA live in `scripts/acp-release.json`;
dependency switching, artifact verification and the browser fixture read that
same file. The exact Composer constraint and lock must match it.
`acp.yml` runs Windows consumer lanes against both current sibling source and
the actual release archive resolved through Packagist. It verifies the release's
source SHA and dist installation. The fake providers belong to the Lab's tests,
since release archives exclude package tests. No model calls or real tools run.
The normal local install uses the exact released archive; the noncanonical ACP
path entry only inventories the source sibling. The source lane explicitly
selects its development alias.
Both lanes exercise both providers, resume, model refusal, Claude wildcard tool
denial (including a future tool), Codex approval denial, malformed native config,
duplicate delivery and verified process cleanup. Portable transport tests check
effective MCP isolation and fixed policy; browser controls check provider/model
selection, Continue and escaped output. Ubuntu runs portable checks;
Windows-only process tests are named skips there. POSIX containment remains open.

The ACP page defaults to Claude/haiku, without changing the Lab's global provider
defaults. Codex uses the native account's model unless one is selected. Resume
requires the same provider and a completed source turn. Codex replay is stored
and shown separately from the new answer. Both providers use their native login;
the Lab does not forward API keys. The Overseer worker also runs ACP jobs.

Claude's wildcard hook denies every tool. Codex has a bounded conversation policy:
read-only sandbox, untrusted approval policy, shell/search/apps/subagents disabled,
all effective inherited and explicit MCP servers disabled by ID, and every ACP
permission request declined. Native tools can bypass ACP permission callbacks;
an empty MCP map is deep-merged by Codex and does not disable inherited servers.
The host reads effective configuration on the same connection before thread
start/resume and refuses the session if it cannot verify isolation. This is a
measured policy for the installed CLI, not a universal denial of future tools.

Optional native control (Windows, measured Codex CLI 0.163.0):

```sh
node scripts/native-acp-policy.mjs <php.exe> <codex.exe>
```

It uses owned disposable homes and local model/MCP fixtures, without paid model
calls or user credentials. Harmless shell and auto-approved inherited MCP calls
are positive controls; the identical hidden native invocations must fail under
the Lab policy on both start and resume. Every process tree must be verified
empty. Recheck these controls when upgrading the native CLI. The general ACP
limitations for model-list paging and protocol metadata (G-99/G-100) remain open.

## The improvement loop

State the expected outcome before execution. Preserve the frozen spec and its
digest, independently checkable receipts, explicit dissent, and the human's
review. Failures and inconclusive runs must remain visible. A meaningful
finding becomes a file-first 0L report and a regression control; a deliberate
mutation must show that the control can detect the defect.

The dogfood group covers Consensus collection through review, benchmark
dispatch, proof/receipt validation, scoring, and result presentation. It includes
successful controls alongside refusals: a system broken shut cannot earn a
pass by refusing everything. It is deterministic integration evidence, not an
assessment of the scientific quality of a model's answer. No autonomous process
can claim to incorporate every new RSI research method merely because CI passes.

## Local prerequisites and diagnosis

Use Genie's Processes panel to keep these running:

| Process | Command | Purpose |
|---|---|---|
| TypeScript agent, from prism-ts | `node agent/server.mjs` after `npm run build` | Consensus and port probes |
| Python agent, from prism-py | `python agent/server.py` | Consensus and port probes |
| Overseer worker, from prism-labs | `php artisan queue:work --queue=overseer --sleep=1 --tries=1 --timeout=1800` | Design conversations and Consensus collection |
| Workflow worker | `php artisan queue:work --queue=default --sleep=1 --tries=1 --timeout=1800` | PHP benchmark lanes and compaction probes |
| Commentary worker | `php artisan queue:work --queue=commentary --sleep=1 --tries=1 --timeout=120` | Run narration |
| Scoring worker | `php artisan queue:work --queue=scoring --sleep=1 --tries=1 --timeout=180` | Blind rubric scoring |

Leave capacity for the site's own processes. Four PHP web workers plus the
site server and the six processes above require eleven slots. A saved bare
`npm` command fails under Windows CreateProcess; the direct Node command works
on both platforms. Build the TypeScript port before starting its agent and
restart both language agents after changing their loaded code. Restart queue
workers after changing application code. Set the database queue's retry delay
longer than its longest job timeout when using multiple workers.

Consensus and Benchmarks show a separate, free readiness check of both language
agents. It distinguishes stopped agents, missing credentials, stale loaded code,
and absent capabilities. Readiness is not a successful live provider call.
Consensus submission queues work immediately and polls while collecting. Its
responses retain failure reasons; empty answers and semantic refusals do not
count as opinions. A failed job closes the run without inventing a consensus.

**TypeScript and Python benchmark lanes remain unsupported (G-10).** Their
agents have no lane executor. Starting the processes or passing conformance
does not close that gap. The preflight must keep refusing such lanes until the
shared execution contract and both runners exist. PHP benchmark lanes remain
the positive control; their workers and provider configuration must be healthy.

## Reproduce the gates

```sh
composer test
vendor/bin/phpunit --group dogfood --fail-on-empty-test-suite
node --test scripts/dogfood-dependencies.test.mjs
npx tsc --noEmit
npm run test:ui
npx playwright install chromium
npm run test:dogfood-ui
npm run build
composer audit
npm audit --audit-level=high
node scripts/dogfood-dependencies.mjs --currency
node scripts/dogfood-dependencies.mjs --composer-currency
node scripts/dogfood-dependencies.mjs
```

Run the last command from the usual envelope layout with all siblings present.
It writes `dogfood-evidence.json`. The browser controls intercept all network
requests and use fixtures; they do not start a server, touch the local database,
or spend provider tokens.
