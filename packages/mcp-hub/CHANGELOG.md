# Changelog

All notable changes to `@at-series/mcp-hub`.
This package is consumed by AT Terminal, AT JumpServer, AT Grafana, AT Nacos, AT Jenkins, and AT Database —
every entry below is written for those plugin authors.

## 0.4.0

### Added

- **Cross-plugin operable target discovery (`at_list_targets` + `GET /health.targets`)**
  ([protocol/v1.md §7.4](../../docs/protocol/v1.md#optional-targets-summary-array-in-get-health),
  [protocol/v2.md §3.4](../../docs/protocol/v2.md#34-at_list_targets)):
  - Added the 6th Hub built-in meta-tool `at_list_targets` (`risk: "read"`, always
    exposed, included in installer `autoApprove`, excluded from `agent-ops` audit
    logs). Agents can now inspect connected sessions and configured instances
    across all healthy plugins (`pluginId`, `id`, `name`, `kind`, `state`,
    `endpoint`, `active`, `meta`) in one call before calling `at_select_tools`.
  - Extended `BridgeHealthResponse` (`GET /health`) with an optional
    `targets?: BridgeTargetSummary[]` array. Bridges build this purely from
    in-memory / local configuration state (no remote network I/O; never written
    to disk registry files) and MUST apply the same background-access
    authorization filter as their business `*_list_*` tools.
  - Added Hub-side defensive sanitization (`sanitizeBridgeTargets`,
    `sanitizeEndpoint`): strips URL userinfo and `?query`/`#fragment`, removes
    secret-like `meta` keys, clamps strings to 128 chars, caps `meta` at 6
    primitive keys, and caps per-bridge targets at 50 (`active` > `connected` >
    `configured`).
  - `at_list_targets` runs a lightweight health-only pass (`GET /health` only,
    no `GET /tools`) with a 1 s TTL (`DEFAULT_TARGETS_REFRESH_TTL_MS`),
    deduplicates `configured` entries across same-`pluginId` windows while
    retaining per-window `connected` sessions, and lists healthy Bridges that
    omit `targets` in `providersWithoutTargetReport`.
- Exported `TargetConnectionState`, `BridgeTargetSummary`, `ListTargetsArgs`,
  `ListedTarget`, `ListTargetsResult`, `MAX_BRIDGE_TARGETS`,
  `TARGET_FIELD_MAX_CHARS`, `TARGET_META_MAX_KEYS`,
  `DEFAULT_TARGETS_REFRESH_TTL_MS`, `buildListTargetsResult`,
  `sanitizeBridgeTargets`, and `sanitizeEndpoint`.
- **Dead-PID & orphan temp-file registry garbage collection**
  ([protocol/v1.md §5](../../docs/protocol/v1.md#5-registry-directory-files-and-atomic-updates)):
  - Added `gcDeadBridgeRecords`, `isProcessAlive`, `DEFAULT_ORPHAN_TMP_AGE_MS`,
    and `DEFAULT_STALE_BRIDGE_RECORD_MS`. Hub startup and periodic maintenance
    prune dead-PID bridge records (`pid` dead beyond grace window) and aged
    orphan `.*.tmp` files while checking live processes with `process.kill(pid, 0)`.
- **On-disk `hub-version.json` drift detection in `at_list_providers`**
  ([protocol/v2.md §3.1](../../docs/protocol/v2.md#31-at_list_providers)):
  - Added optional `diskHubVersion` and `hubRestartRequired` fields to
    `ListProvidersResult` so agents can detect when a newer on-disk `hub.js`
    has been deployed after the running Hub process started.

### Changed

- **Target-aware tool call routing (`orderBridgesForTool`)**
  ([protocol/v1.md §8.3](../../docs/protocol/v1.md#83-tool-call-routing)):
  - `orderBridgesForTool(name, bridges, args?)` and `tools/call` now inspect
    request string arguments (such as `connectionId`, `sessionId`, `targetId`,
    `instance`, `endpoint`) against each Bridge's cached `targets` summary and
    rank matching connected/configured Bridges ahead of generic `active` ties.
- **Selective `fs.watch` refresh & temp-file filtering**
  ([protocol/v1.md §8.4](../../docs/protocol/v1.md#84-refresh-and-caching-model)):
  - `watchBridgeRegistry` ignores non-`.json` temporary files (e.g. `.tmp`),
    and the Hub tracks per-record signatures (`lastSeenRecordSig`) so a change in
    one plugin triggers targeted probing of changed records without bypassing
    `HEALTHY_REPROBE_MS` / `UNHEALTHY_BACKOFF_MS` for untouched sibling Bridges.
- **Multi-token AND search & relevance ranking in `at_search_tools`**
  ([protocol/v2.md §3.2](../../docs/protocol/v2.md#32-at_search_tools)):
  - `searchTools` splits whitespace-separated query tokens, requires all tokens to
    match across tool metadata, and ranks exact/prefix name matches above
    description/provider matches.
- **`at_list_targets` empty-pool demand refresh**
  ([protocol/v2.md §3.4](../../docs/protocol/v2.md#34-at_list_targets)):
  - When `healthyBridges.length === 0`, `at_list_targets` triggers a demand
    refresh even within `DEFAULT_TARGETS_REFRESH_TTL_MS` so newly started
    plugins are picked up immediately.

### Security & Hardening

- **Recursive `0700` `.at-series` directory tightening**:
  - `ensureDir` (`atomicWrite.ts`) and `watchBridgeRegistry` (`watch.ts`) tighten
    newly created and existing `.at-series` ancestor/intermediate directories to
    `0700`.
- **Audit logger & sanitizer hardening**:
  - Added an `error` listener to the audit `WriteStream` so disk/FD errors fall
    back to stderr instead of crashing the Hub process.
  - Added linear-time ($O(N)$) URL userinfo password redaction, additional query
    secret parameters, and circular-reference (`[CIRCULAR]`) + `MAX_SANITIZE_DEPTH`
    (`16`, `[MAX_DEPTH]`) guards in `audit/sanitize.ts`.

### Migration

Bridge wire `protocolVersion` stays **`1`** and Hub `protocolVersion` stays
**`2`**. Un-upgraded Bridges continue to work and appear under
`providersWithoutTargetReport`. Upgrade plugins to `@at-series/mcp-hub@^0.4.0`
and re-bundle `dist/hub.js` so `syncHubBundle` elects `0.4.0` and
`ensureAtSeriesMcpConfig` updates `autoApprove` to include `at_list_targets`.

## 0.3.4

### Fixed

- **Hub stdio process now exits when the IDE client disconnects.** stdin
  `end`/`close`/`EPIPE` and stdout/stderr `EPIPE` trigger a single shutdown
  plus `process.exit(0)`. `uncaughtException` no longer writes stderr on a
  dead PIPE (that loop was leaving PPID=1 orphans at ~350 MB and ~90% CPU).
  Transient non-stdio exceptions are still logged and non-fatal.

## 0.3.3

### Changed

- **Hub hot path no longer blocks on bridge probes** (requirements D12/H9,
  [protocol/v1.md §8](../../docs/protocol/v1.md)). `createHubRuntime` returns
  immediately and runs the first catalog baseline in the background;
  `tools/list` reuses the in-memory catalog when a refresh completed within
  the last 2s; `tools/call` routes from memory and only runs one on-demand
  refresh on a winner miss. On-demand passes skip bridges whose last probe
  failure is newer than 4s; the 5s timer skips healthy bridges probed
  successfully within 15s; registry records with `updatedAt` older than 90s
  are treated as stale without an HTTP probe (v1 §5).
- **Per-bridge `/health` and `/tools` are probed concurrently** (v1 §8.2).
  Tools bytes are adopted only when health succeeded.
- **Invoke transport failures demote the bridge in memory immediately**
  (v1 §8.3.5) before failing over to the next same-pluginId bridge; a
  `NOT_FOUND` / target-unknown `VALIDATION_ERROR` response also fails over
  once (v1 §8.3.6).
- **Selection winner grace** ([protocol/v2.md §4](../../docs/protocol/v2.md)):
  a selected name missing from the winner set is retained for 15s of
  continuous absence, so a health blip no longer forces a new
  `at_select_tools` after recovery. `tools/list` still exposes only
  `selected ∩ current winners`.
- **Default `AT_SERIES_TOOL_SELECTION_IDLE_MS` is now `120000`** (was 30s),
  aligned with the 120s `/invoke` confirmation ceiling; business invoke
  completion now also counts as selection activity (v2 §4.1). The MCP config
  installer still writes an explicit `0`.
- **Slimmer meta-tool responses** (v2 §3): `at_list_providers` serializes
  compact JSON; `at_search_tools` hit descriptions are truncated to
  `SEARCH_DESCRIPTION_MAX_CHARS` (120; new export) while `at_get_tool` keeps
  the full text; meta-tool descriptions were shortened.
- Audit records are handed to `AuditLogger` with raw params/preview;
  redaction and truncation run on the asynchronous write path only
  (v1 §3.4), never on the MCP response path.
- Registry **poll fallback** compares a directory fingerprint (name +
  mtime + size) and only fires `onChange` when it changes (v1 §8.4).
- `listBridgeRecords` reads registry JSON files concurrently, preserving
  `readdir` order.
- `withFileLock` steals a lock immediately when its recorded `pid` is
  dead, even if `acquiredAt` is fresh (v1 §8.6). Unparseable lock files
  younger than 250ms are treated as still being written, not stolen.
- `atomicWriteFile` retries `rename` twice on `EPERM`/`EBUSY`/`EACCES`.
- `FsBridgePublisher.heartbeat` / `updateTools` reuse an in-memory copy
  of the last written record instead of re-reading the file.

### Migration

No plugin code changes. Bridge wire stays `protocolVersion: 1`; Hub surface
stays `2`. Bridges should keep heartbeating at least every 30s — records
older than 90s are now actually skipped as stale.

## 0.3.2

### Added

- **Hub-local agent ops audit log.** Business `tools/call` is recorded as JSONL
  under `~/.at-series/logs/<hostApp>/agent-ops-YYYY-MM-DD-<pid>.jsonl`. Disable
  with `AT_SERIES_AUDIT_LOG=false`. Meta-tools are not recorded. Writes are
  async (queue cap 100) and must not change the MCP result. See
  [protocol/v1.md §3.4](../../docs/protocol/v1.md).

### Changed

- Installer `autoApprove` is documented as **Hub meta-tools only** (no business
  `risk=read` tools). Protocol §9, requirements D20/C6, and `AGENTS.md` now
  match the implementation.
- Plugin integration guide now covers `detectHostApp({ ... })`, VSIX
  `copy-hub.mjs` packaging, `await syncHubBundle` before
  `ensureAtSeriesMcpConfig`, `uninstallAtSeriesMcpConfig`, Continue
  `workspaceFolder`, and heartbeat `capabilities` patches.

### Migration

Bump the plugin dependency so `syncHubBundle` elects this semver over `0.3.0`.
Bridge wire stays `1`; Hub surface stays `2`.

## 0.3.0

### Security

- **Outbound redirects are now refused.** The Hub→Bridge client sends
  `redirect: 'error'`. Previously a `3xx` from a Bridge port would forward
  `x-at-series-token` — and, on `307`, the full tool arguments — to whatever
  host the `Location` named. See [protocol/v1.md §7.1](../../docs/protocol/v1.md).
- **Bridge responses are capped at 2 MiB**, matching the request-side limit
  v1 already specified. Oversized responses are aborted mid-stream instead of
  being buffered into the Hub process.
- **Timing-safe token helpers.** `timingSafeEqualToken` and `createBridgeToken`
  are now exported from `@at-series/mcp-hub` to prevent timing side-channel attacks.
- **Atomic permission-preserving writes.** `atomicWriteFile` and `withFileLock`
  prevent race conditions and ensure files/directories adhere to `0600`/`0700` modes.

### Fixed

- `GET /tools` (5 s) and `POST /invoke` (120 s) now have abort timeouts. A
  wedged Bridge used to hang every `tools/list` and `tools/call` indefinitely.
- A non-`ENOENT` registry read failure no longer terminates the Hub. The
  previous catalog is retained and the cause is logged to stderr.
- `syncHubBundle` now validates the real on-disk SHA-256 hash of `hub.js` before
  skipping bundle synchronization.
- Configuration installer handles syntax errors (comments, trailing commas) gracefully
  without overwriting user config files, preserves indentation (2/4 spaces, tabs),
  and writes `.bak` backups.

### Added

- `BridgeRequestOptions` (exported) — optional `timeoutMs` override on
  `bridgeGetHealth`, `bridgeGetTools`, and `bridgeInvoke`.
- `AT_SERIES_LOG_LEVEL` (`silent` | `error` | `warn` | `info`, default `warn`)
  controls stderr diagnostics. Tokens are redacted from log lines.
- `detectHostApp` / `slugifyHostAppId` / `DetectHostAppInput` are now exported,
  unifying IDE environment detection across all plugins.
- MCP Tool Annotations mapping for `risk` attributes (`read` / `write` / `exec`).

### Changed

- Bridges are probed in parallel during catalog refresh. Registry ordering is
  preserved, so conflict-tie winners are unchanged.

### Migration

No plugin code changes are required. Bridge wire `protocolVersion` stays `1`.
Verify that your Bridge answers `/health` and `/tools` from cached state
within the §7.8 ceilings rather than doing product I/O on those paths.

## 0.2.2

### Added

- `detectHostApp` / `slugifyHostAppId` / `DetectHostAppInput` initial export.
