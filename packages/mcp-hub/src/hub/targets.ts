import {
  MAX_BRIDGE_TARGETS,
  TARGET_FIELD_MAX_CHARS,
  TARGET_META_MAX_KEYS,
  type BridgeTargetSummary,
  type HostApp,
  type ListedTarget,
  type ListTargetsArgs,
  type ListTargetsResult
} from '../protocol/index';
import { scoreBridge, type HealthyBridge } from './aggregate';

const SECRET_META_KEYS = new Set([
  'password',
  'passwd',
  'pass',
  'pwd',
  'secret',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'apikey',
  'api_key',
  'privatekey',
  'private_key',
  'authorization',
  'auth',
  'cookie',
  'credential',
  'credentials'
]);

function clampTargetString(value: string): string {
  return value.slice(0, TARGET_FIELD_MAX_CHARS);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isSecretMetaKey(key: string): boolean {
  const lower = key.toLowerCase();
  const normalized = lower.replace(/[^a-z0-9]/g, '');
  return SECRET_META_KEYS.has(lower) || SECRET_META_KEYS.has(normalized);
}

/**
 * Strip URL credentials (userinfo) and query/fragment portions from an endpoint,
 * clamping the output to TARGET_FIELD_MAX_CHARS.
 */
export function sanitizeEndpoint(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  let cleaned = trimmed;
  if (trimmed.includes('://')) {
    try {
      const parsed = new URL(trimmed);
      parsed.username = '';
      parsed.password = '';
      parsed.search = '';
      parsed.hash = '';
      const pathname = parsed.pathname === '/' ? '' : parsed.pathname;
      cleaned = `${parsed.origin}${pathname}`;
    } catch {
      cleaned = stripBareEndpointSecrets(trimmed);
    }
  } else {
    cleaned = stripBareEndpointSecrets(trimmed);
  }

  cleaned = cleaned.trim();
  return cleaned.length > 0 ? clampTargetString(cleaned) : undefined;
}

function stripBareEndpointSecrets(value: string): string {
  const withoutQueryOrHash = value.split(/[?#]/, 1)[0] ?? '';
  const schemeIdx = withoutQueryOrHash.indexOf('://');
  if (schemeIdx !== -1) {
    const scheme = withoutQueryOrHash.slice(0, schemeIdx + 3);
    const rest = withoutQueryOrHash.slice(schemeIdx + 3);
    const slashIdx = rest.indexOf('/');
    const authority = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const pathPart = slashIdx === -1 ? '' : rest.slice(slashIdx);
    const atIdx = authority.lastIndexOf('@');
    const cleanAuthority = atIdx === -1 ? authority : authority.slice(atIdx + 1);
    return `${scheme}${cleanAuthority}${pathPart}`;
  }
  const atIdx = withoutQueryOrHash.lastIndexOf('@');
  if (atIdx !== -1) {
    const beforeAt = withoutQueryOrHash.slice(0, atIdx);
    if (beforeAt.includes(':')) {
      return withoutQueryOrHash.slice(atIdx + 1);
    }
  }
  return withoutQueryOrHash;
}

function sanitizeMeta(
  raw: unknown
): Record<string, string | number | boolean> | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  const result: Record<string, string | number | boolean> = {};
  let count = 0;

  for (const [rawKey, value] of Object.entries(raw)) {
    if (count >= TARGET_META_MAX_KEYS) {
      break;
    }
    const key = rawKey.trim();
    if (key.length === 0 || isSecretMetaKey(key)) {
      continue;
    }
    const safeKey = clampTargetString(key);
    if (typeof value === 'string') {
      result[safeKey] = clampTargetString(value);
      count += 1;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      result[safeKey] = value;
      count += 1;
    } else if (typeof value === 'boolean') {
      result[safeKey] = value;
      count += 1;
    }
  }

  return count > 0 ? result : undefined;
}

function sanitizeSingleTarget(raw: unknown): BridgeTargetSummary | undefined {
  if (!isPlainObject(raw)) {
    return undefined;
  }
  if (
    typeof raw.id !== 'string' ||
    raw.id.trim() === '' ||
    typeof raw.name !== 'string' ||
    raw.name.trim() === '' ||
    typeof raw.kind !== 'string' ||
    raw.kind.trim() === '' ||
    (raw.state !== 'connected' && raw.state !== 'configured')
  ) {
    return undefined;
  }

  const endpoint = sanitizeEndpoint(raw.endpoint);
  const meta = sanitizeMeta(raw.meta);

  return {
    id: clampTargetString(raw.id.trim()),
    name: clampTargetString(raw.name.trim()),
    kind: clampTargetString(raw.kind.trim().toLowerCase()),
    state: raw.state,
    ...(endpoint !== undefined ? { endpoint } : {}),
    ...(raw.active === true ? { active: true } : {}),
    ...(meta !== undefined ? { meta } : {})
  };
}

/**
 * Normalize and cap `/health.targets` from a single Bridge (v1 §7.4).
 * Non-array input returns `{ targets: undefined, truncated: false }` so an
 * un-upgraded or malformed Bridge is not marked unhealthy.
 */
export function sanitizeBridgeTargets(raw: unknown): {
  targets: BridgeTargetSummary[] | undefined;
  truncated: boolean;
} {
  if (!Array.isArray(raw)) {
    return { targets: undefined, truncated: false };
  }

  const sanitized: Array<{ target: BridgeTargetSummary; index: number }> = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = sanitizeSingleTarget(raw[i]);
    if (entry) {
      sanitized.push({ target: entry, index: i });
    }
  }

  if (sanitized.length <= MAX_BRIDGE_TARGETS) {
    return {
      targets: sanitized.map((item) => item.target),
      truncated: false
    };
  }

  sanitized.sort((a, b) => {
    const aActive = a.target.active === true ? 0 : 1;
    const bActive = b.target.active === true ? 0 : 1;
    if (aActive !== bActive) return aActive - bActive;
    const aState = a.target.state === 'connected' ? 0 : 1;
    const bState = b.target.state === 'connected' ? 0 : 1;
    if (aState !== bState) return aState - bState;
    return a.index - b.index;
  });

  return {
    targets: sanitized.slice(0, MAX_BRIDGE_TARGETS).map((item) => item.target),
    truncated: true
  };
}

function compareBridgeDesc(a: HealthyBridge, b: HealthyBridge): number {
  const [aTargets, aUpdated] = scoreBridge(a);
  const [bTargets, bUpdated] = scoreBridge(b);
  if (bTargets !== aTargets) return bTargets - aTargets;
  return bUpdated - aUpdated;
}

function matchesQuery(target: ListedTarget, queryLower: string): boolean {
  const fields: string[] = [
    target.name,
    target.id,
    target.kind,
    target.pluginId,
    ...(target.endpoint ? [target.endpoint] : [])
  ];
  if (target.meta) {
    for (const val of Object.values(target.meta)) {
      fields.push(String(val));
    }
  }
  return fields.some((field) => field.toLowerCase().includes(queryLower));
}

function compareListedTargets(a: ListedTarget, b: ListedTarget): number {
  const aState = a.state === 'connected' ? 0 : 1;
  const bState = b.state === 'connected' ? 0 : 1;
  if (aState !== bState) return aState - bState;

  const aActive = a.active === true ? 0 : 1;
  const bActive = b.active === true ? 0 : 1;
  if (aActive !== bActive) return aActive - bActive;

  const pluginCmp = a.pluginId.localeCompare(b.pluginId);
  if (pluginCmp !== 0) return pluginCmp;

  const nameCmp = a.name.localeCompare(b.name);
  if (nameCmp !== 0) return nameCmp;

  return a.id.localeCompare(b.id);
}

/**
 * Aggregate, deduplicate, filter, and sort targets across healthy Bridges (v2 §3.4).
 */
export function buildListTargetsResult(input: {
  hostApp: HostApp;
  updatedAt?: number;
  healthy: HealthyBridge[];
  filters?: ListTargetsArgs;
}): ListTargetsResult {
  const filters = input.filters ?? {};
  const pluginFilter = filters.pluginId?.trim();
  const kindFilter = filters.kind?.trim().toLowerCase();
  const stateFilter = filters.state ?? 'all';
  const queryLower = filters.query?.trim().toLowerCase();

  const ranked = [...input.healthy].sort(compareBridgeDesc);

  const reportingPlugins = new Set<string>();
  const providerNames = new Map<string, string>();
  for (const bridge of ranked) {
    const pid = bridge.record.pluginId;
    if (!providerNames.has(pid)) {
      providerNames.set(pid, bridge.record.pluginDisplayName);
    }
    if (bridge.targets !== undefined) {
      reportingPlugins.add(pid);
    }
  }

  const providersWithoutTargetReport = [...providerNames.entries()]
    .filter(([pid]) => !reportingPlugins.has(pid))
    .filter(([pid]) => !pluginFilter || pid === pluginFilter)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pluginId, pluginDisplayName]) => ({ pluginId, pluginDisplayName }));

  const seenConnected = new Set<string>();
  const seenConfigured = new Set<string>();
  const aggregated: ListedTarget[] = [];

  for (const bridge of ranked) {
    if (!bridge.targets) {
      continue;
    }
    const { pluginId, pluginDisplayName, bridgeId } = bridge.record;
    for (const item of bridge.targets) {
      if (item.state === 'connected') {
        const key = `${pluginId}\0${bridgeId}\0${item.id}`;
        if (seenConnected.has(key)) continue;
        seenConnected.add(key);
      } else {
        const key = `${pluginId}\0${item.id}`;
        if (seenConfigured.has(key)) continue;
        seenConfigured.add(key);
      }
      aggregated.push({
        ...item,
        pluginId,
        pluginDisplayName,
        bridgeId
      });
    }
  }

  const filtered = aggregated
    .filter((target) => !pluginFilter || target.pluginId === pluginFilter)
    .filter((target) => !kindFilter || target.kind === kindFilter)
    .filter((target) => stateFilter === 'all' || target.state === stateFilter)
    .filter((target) => !queryLower || matchesQuery(target, queryLower))
    .sort(compareListedTargets);

  return {
    hostApp: input.hostApp,
    updatedAt: input.updatedAt ?? Date.now(),
    targets: filtered,
    truncated: ranked.some((bridge) => bridge.targetsTruncated === true),
    providersWithoutTargetReport
  };
}
