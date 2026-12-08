/**
 * AT Series Hub Protocol v2 + Bridge wire v1 — typed contracts.
 * Normative prose: docs/protocol/v1.md (Bridge wire), docs/protocol/v2.md (Hub progressive exposure).
 *
 * This package intentionally has no vscode dependency.
 */

/** Bridge registry / GET /tools wire version (plugins still publish this). */
export const AT_SERIES_BRIDGE_PROTOCOL_VERSION = 1 as const;

/** Hub MCP surface + list_providers / hub-version protocol stamp. */
export const AT_SERIES_HUB_PROTOCOL_VERSION = 2 as const;

/**
 * @deprecated Prefer AT_SERIES_BRIDGE_PROTOCOL_VERSION for Bridge publish/parse,
 * and AT_SERIES_HUB_PROTOCOL_VERSION for Hub stamps (list_providers / hub-version).
 * Kept at Bridge v1 so existing plugins that still import this constant keep publishing protocolVersion: 1.
 */
export const AT_SERIES_PROTOCOL_VERSION = AT_SERIES_BRIDGE_PROTOCOL_VERSION;

export const AT_SERIES_ROOT_DIRNAME = '.at-series';
export const AT_SERIES_MCP_DIRNAME = 'mcp';
export const AT_SERIES_BRIDGES_DIRNAME = 'bridges';
export const AT_SERIES_LOGS_DIRNAME = 'logs';
export const AT_SERIES_HUB_FILENAME = 'hub.js';
export const AT_SERIES_HUB_VERSION_FILENAME = 'hub-version.json';

/** Env var injected into IDE MCP server config. */
export const AT_SERIES_HOST_APP_ENV = 'AT_SERIES_HOST_APP';

/** Primary auth header Hub -> Bridge. */
export const AT_SERIES_TOKEN_HEADER = 'x-at-series-token';

/** Legacy headers Bridges may accept during migration. */
export const AT_SERIES_LEGACY_TOKEN_HEADERS = [
  'x-at-terminal-token',
  'x-at-jumpserver-terminal-token'
] as const;

export const BRIDGE_HOST = '127.0.0.1';
export const BRIDGE_MAX_BODY_BYTES = 2 * 1024 * 1024;

export const MCP_SERVER_DISPLAY_NAME = 'AT Series';

export const HUB_BUILTIN_TOOL_NAMES = [
  'at_list_providers',
  'at_list_targets',
  'at_search_tools',
  'at_get_tool',
  'at_select_tools',
  'at_clear_tool_selection'
] as const;

export const MAX_BRIDGE_TARGETS = 50;
export const TARGET_FIELD_MAX_CHARS = 128;
export const TARGET_META_MAX_KEYS = 6;
export const DEFAULT_TARGETS_REFRESH_TTL_MS = 1000;

export const AT_SERIES_TOOL_DISCOVERY_ENV = 'AT_SERIES_TOOL_DISCOVERY';
export const AT_SERIES_TOOL_DISCOVERY_THRESHOLD_ENV =
  'AT_SERIES_TOOL_DISCOVERY_THRESHOLD';

/** Idle TTL for progressive selection auto-clear (milliseconds). `0` disables. */
export const AT_SERIES_TOOL_SELECTION_IDLE_MS_ENV =
  'AT_SERIES_TOOL_SELECTION_IDLE_MS';

/**
 * Max business-tool calls after select before auto-clear.
 * `0` disables the call-budget path.
 */
export const AT_SERIES_TOOL_SELECTION_MAX_CALLS_ENV =
  'AT_SERIES_TOOL_SELECTION_MAX_CALLS';

/** Hub local JSONL audit of business tools/call. Unset = enabled. */
export const AT_SERIES_AUDIT_LOG_ENV = 'AT_SERIES_AUDIT_LOG';
export const AT_SERIES_AUDIT_RETENTION_DAYS_ENV =
  'AT_SERIES_AUDIT_RETENTION_DAYS';
export const AT_SERIES_AUDIT_MAX_FIELD_BYTES_ENV =
  'AT_SERIES_AUDIT_MAX_FIELD_BYTES';

export const DEFAULT_AUDIT_RETENTION_DAYS = 30;
export const DEFAULT_AUDIT_MAX_FIELD_BYTES = 4096;

export const DEFAULT_TOOL_DISCOVERY_THRESHOLD = 20;

/**
 * Default selection idle TTL (v2 §4.1): aligned with the 120s `/invoke`
 * confirmation ceiling so a blocked confirmation dialog cannot outlive the
 * selection that exposed the tool. The MCP config installer overrides this
 * with an explicit `0` (v1 §9.1).
 */
export const DEFAULT_TOOL_SELECTION_IDLE_MS = 120_000;

/**
 * `at_search_tools` hit descriptions are truncated to this many UTF-16 code
 * units (`String.prototype.slice`; v2 §3.2). Full text stays in `at_get_tool`.
 */
export const SEARCH_DESCRIPTION_MAX_CHARS = 120;

/** Default call budget disabled (idle TTL is the primary auto-clear path). */
export const DEFAULT_TOOL_SELECTION_MAX_CALLS = 0;

export type ToolDiscoveryMode = 'auto' | 'always' | 'off';

export type HostApp =
  | 'vscode'
  | 'cursor'
  | 'kiro'
  | 'qoder'
  | 'windsurf'
  | 'continue'
  | 'unknown'
  | (string & {});

export {
  detectHostApp,
  slugifyHostAppId,
  type DetectHostAppInput
} from './detectHostApp';

export type ToolRisk = 'read' | 'write' | 'exec';

export type BridgeErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'VALIDATION_ERROR'
  | 'USER_CANCELLED'
  | 'INTERNAL_ERROR'
  | 'UNAVAILABLE';

/** JSON Schema object used as MCP tool inputSchema. */
export type JsonSchemaObject = {
  type?: string;
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean | JsonSchemaObject;
  [key: string]: unknown;
};

export interface ToolCatalogEntry {
  name: string;
  title: string;
  description: string;
  risk: ToolRisk;
  inputSchema: JsonSchemaObject;
}

export interface BridgeEndpoints {
  health: string;
  tools: string;
  invoke: string;
}

export const DEFAULT_BRIDGE_ENDPOINTS: BridgeEndpoints = {
  health: '/health',
  tools: '/tools',
  invoke: '/invoke'
};

export interface BridgeRegistryRecord {
  protocolVersion: typeof AT_SERIES_BRIDGE_PROTOCOL_VERSION | number;
  bridgeId: string;
  pluginId: string;
  pluginDisplayName: string;
  pluginVersion: string;
  hostApp: HostApp;
  port: number;
  token: string;
  pid: number;
  updatedAt: number;
  endpoints?: Partial<BridgeEndpoints>;
  tools: ToolCatalogEntry[];
  capabilities?: {
    connectedTargets?: number;
    [key: string]: unknown;
  };
}

export interface HubVersionRecord {
  version: string;
  protocolVersion: number;
  writtenByPluginId: string;
  writtenByPluginVersion: string;
  writtenAt: number;
  bundleSha256: string;
}

export interface BridgeErrorBody {
  error: {
    code: BridgeErrorCode | string;
    message: string;
    details?: unknown;
  };
}

export type TargetConnectionState = 'connected' | 'configured';

export interface BridgeTargetSummary {
  /** Stable target identifier within the plugin (e.g. terminalId, serverId, connectionId, instanceId). */
  id: string;
  /** Human-readable label (e.g. "PROD-mysql-从", "本地MySQL", "prod-grafana"). */
  name: string;
  /** Lowercase target kind (e.g. "ssh", "mysql", "postgresql", "redis", "grafana", "nacos", "jenkins"). */
  kind: string;
  /** "connected" for active live session/pool; "configured" for saved authorized target. */
  state: TargetConnectionState;
  /** Sanitized host, host:port, or origin URL (must not contain credentials or query/fragment). */
  endpoint?: string;
  /** True when this target is currently focused/active in the plugin window. */
  active?: boolean;
  /** Up to 6 non-sensitive primitive metadata fields. */
  meta?: Record<string, string | number | boolean>;
}

export interface BridgeHealthResponse {
  ok: true;
  protocolVersion: number;
  bridgeId: string;
  pluginId: string;
  pluginDisplayName: string;
  pluginVersion: string;
  hostApp: HostApp;
  pid: number;
  updatedAt: number;
  connectedTargets?: number;
  toolCount?: number;
  /** Optional lightweight target summaries; omit if not reporting targets. */
  targets?: BridgeTargetSummary[];
}

export interface ListTargetsArgs {
  pluginId?: string;
  kind?: string;
  state?: 'connected' | 'configured' | 'all';
  query?: string;
}

export interface ListedTarget extends BridgeTargetSummary {
  pluginId: string;
  pluginDisplayName: string;
  bridgeId: string;
}

export interface ListTargetsResult {
  hostApp: HostApp;
  updatedAt: number;
  targets: ListedTarget[];
  truncated: boolean;
  providersWithoutTargetReport: Array<{
    pluginId: string;
    pluginDisplayName: string;
  }>;
}

export interface BridgeToolsResponse {
  protocolVersion: number;
  tools: ToolCatalogEntry[];
}

export interface BridgeInvokeRequest {
  name: string;
  arguments: Record<string, unknown>;
}

export interface BridgeInvokeSuccess {
  ok: true;
  name: string;
  result: unknown;
}

export type BridgeInvokeResponse = BridgeInvokeSuccess | BridgeErrorBody;

export interface ListProvidersResult {
  hostApp: HostApp;
  hubVersion: string;
  protocolVersion: number;
  /** On-disk hub-version.json semver when strictly newer than the running hubVersion. */
  diskHubVersion?: string;
  /** True when the running Hub process is older than the on-disk bundle and should be restarted. */
  hubRestartRequired?: boolean;
  providers: Array<{
    pluginId: string;
    pluginDisplayName: string;
    pluginVersion?: string;
    bridges: Array<{
      bridgeId: string;
      status: 'healthy' | 'unhealthy' | 'hubTooOld' | 'conflict';
      connectedTargets?: number;
      toolCount?: number;
      updatedAt?: number;
      port?: number;
    }>;
    tools: string[];
    conflicts: string[];
  }>;
  ignoredUnscopedBridgeCount: number;
}

export type ToolSearchHit = {
  name: string;
  title: string;
  description: string;
  risk: ToolRisk;
  pluginId: string;
};

export type SelectToolsResult = {
  selected: string[];
  unknownNames: string[];
  unknownPluginIds: string[];
  exposedBusinessToolCount: number;
};

export interface BridgePublisher {
  publish(record: BridgeRegistryRecord): Promise<void>;
  updateTools(tools: ToolCatalogEntry[]): Promise<void>;
  heartbeat(patch?: {
    updatedAt?: number;
    capabilities?: BridgeRegistryRecord['capabilities'];
  }): Promise<void>;
  unpublish(): Promise<void>;
}

export interface HubBundleSync {
  syncHubBundle(input: {
    version: string;
    bundlePath: string;
    pluginId: string;
    pluginVersion: string;
  }): Promise<{ updated: boolean; activeVersion: string }>;
}

export const PLUGIN_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * Allowed characters in a Bridge endpoint path override (protocol §5.2).
 * Deliberately narrow: the value is concatenated onto `http://127.0.0.1:<port>`,
 * so anything that can start a query, fragment, or authority section must not
 * survive validation.
 */
export const BRIDGE_ENDPOINT_PATH_PATTERN = /^\/[A-Za-z0-9._~\-\/]*$/;

/**
 * A conformant endpoint override: absolute, single-segment-separated, and free
 * of `..` so it cannot climb out of the path space the Bridge advertised.
 */
export function isBridgeEndpointPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    BRIDGE_ENDPOINT_PATH_PATTERN.test(value) &&
    !value.includes('..') &&
    !value.includes('//')
  );
}

/**
 * `hostApp` and `bridgeId` are the only caller-supplied segments of a registry
 * path. Both must be expressible as a single path segment; the charset is what
 * `slugifyHostAppId` already produces, widened only by `.` and `_` so that a
 * lowercase UUID `bridgeId` fits.
 */
export const REGISTRY_PATH_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Registry `port`: an integer in the usable TCP range. */
export function isBridgePort(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535;
}

export function isToolRisk(value: unknown): value is ToolRisk {
  return value === 'read' || value === 'write' || value === 'exec';
}

/** Missing risk is treated as exec (fail closed). */
export function normalizeToolRisk(value: unknown): ToolRisk {
  return isToolRisk(value) ? value : 'exec';
}

export function isAutoApproveRisk(risk: ToolRisk): boolean {
  return risk === 'read';
}

/**
 * Records read through `parseBridgeRegistryRecord` already had their overrides
 * validated, but this is also called directly on caller-supplied records. A
 * non-conformant override falls back to the protocol default instead of
 * throwing, so an outbound request can never be aimed at an attacker-chosen
 * path.
 */
export function resolveBridgeEndpoints(
  record: Pick<BridgeRegistryRecord, 'endpoints'>
): BridgeEndpoints {
  const override = (
    value: string | undefined,
    fallback: string
  ): string => (isBridgeEndpointPath(value) ? value : fallback);

  return {
    health: override(record.endpoints?.health, DEFAULT_BRIDGE_ENDPOINTS.health),
    tools: override(record.endpoints?.tools, DEFAULT_BRIDGE_ENDPOINTS.tools),
    invoke: override(record.endpoints?.invoke, DEFAULT_BRIDGE_ENDPOINTS.invoke)
  };
}
