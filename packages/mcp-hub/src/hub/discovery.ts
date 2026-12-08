import {
  DEFAULT_TOOL_DISCOVERY_THRESHOLD,
  DEFAULT_TOOL_SELECTION_IDLE_MS,
  DEFAULT_TOOL_SELECTION_MAX_CALLS,
  HUB_BUILTIN_TOOL_NAMES,
  SEARCH_DESCRIPTION_MAX_CHARS,
  type SelectToolsResult,
  type ToolCatalogEntry,
  type ToolDiscoveryMode,
  type ToolSearchHit
} from '../protocol/index';

export const META_TOOL_NAMES = new Set<string>(HUB_BUILTIN_TOOL_NAMES);

export type CatalogToolRef = {
  entry: ToolCatalogEntry;
  pluginId: string;
};

export type SelectToolsArgs = {
  pluginIds?: string[];
  names?: string[];
  mode?: string;
};

export type SelectToolsMode = 'replace' | 'add';

export type SelectToolsResolution = SelectToolsResult & {
  mode: SelectToolsMode;
};

export function parseToolDiscoveryMode(raw: unknown): ToolDiscoveryMode {
  return raw === 'auto' || raw === 'always' || raw === 'off' ? raw : 'auto';
}

export function parseToolDiscoveryThreshold(raw: unknown): number {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return DEFAULT_TOOL_DISCOVERY_THRESHOLD;
  }

  const threshold = Number(raw);
  return Number.isInteger(threshold) && threshold >= 0
    ? threshold
    : DEFAULT_TOOL_DISCOVERY_THRESHOLD;
}

/** Parse idle TTL ms. Empty/invalid → default; explicit `0` disables. */
export function parseToolSelectionIdleMs(raw: unknown): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_TOOL_SELECTION_IDLE_MS;
  }
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0
      ? raw
      : DEFAULT_TOOL_SELECTION_IDLE_MS;
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return DEFAULT_TOOL_SELECTION_IDLE_MS;
  }
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0
    ? value
    : DEFAULT_TOOL_SELECTION_IDLE_MS;
}

/** Parse max business calls. Empty/invalid → default; explicit `0` disables. */
export function parseToolSelectionMaxCalls(raw: unknown): number {
  if (raw === undefined || raw === null) {
    return DEFAULT_TOOL_SELECTION_MAX_CALLS;
  }
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0
      ? raw
      : DEFAULT_TOOL_SELECTION_MAX_CALLS;
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return DEFAULT_TOOL_SELECTION_MAX_CALLS;
  }
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0
    ? value
    : DEFAULT_TOOL_SELECTION_MAX_CALLS;
}

export function shouldAutoClearSelection(input: {
  selectedCount: number;
  idleMs: number;
  maxCalls: number;
  businessCallsSinceSelect: number;
  lastActivityAt: number | undefined;
  now: number;
}): 'idle' | 'max_calls' | null {
  if (input.selectedCount === 0) {
    return null;
  }
  if (
    input.maxCalls > 0 &&
    input.businessCallsSinceSelect >= input.maxCalls
  ) {
    return 'max_calls';
  }
  if (
    input.idleMs > 0 &&
    input.lastActivityAt !== undefined &&
    input.now - input.lastActivityAt >= input.idleMs
  ) {
    return 'idle';
  }
  return null;
}

export function searchTools(
  catalog: CatalogToolRef[],
  options: { query: string; pluginId?: string; limit: number }
): ToolSearchHit[] {
  const trimmed = options.query.trim().toLowerCase();
  const limit = Number.isFinite(options.limit)
    ? Math.min(50, Math.max(1, options.limit))
    : 1;
  const tokens = trimmed.split(/\s+/).filter(Boolean);

  const scored: Array<{ hit: ToolSearchHit; score: number; index: number }> = [];

  // Matching runs on the full description; only the returned hit is
  // truncated (v2 §3.2). at_get_tool still serves the complete text.
  for (let i = 0; i < catalog.length; i++) {
    const { entry, pluginId } = catalog[i]!;
    if (options.pluginId !== undefined && pluginId !== options.pluginId) {
      continue;
    }

    const nameLower = entry.name.toLowerCase();
    const titleLower = entry.title.toLowerCase();
    const descLower = entry.description.toLowerCase();

    let score = 0;
    if (tokens.length > 0) {
      const combined = `${nameLower} ${titleLower} ${descLower}`;
      if (!tokens.every((tok) => combined.includes(tok))) {
        continue;
      }
      if (nameLower.includes(trimmed)) score += 100;
      else if (titleLower.includes(trimmed)) score += 60;
      else if (descLower.includes(trimmed)) score += 30;

      for (const tok of tokens) {
        if (nameLower.includes(tok)) score += 10;
        else if (titleLower.includes(tok)) score += 5;
        else score += 1;
      }
    }

    scored.push({
      hit: {
        name: entry.name,
        title: entry.title,
        description: entry.description.slice(0, SEARCH_DESCRIPTION_MAX_CHARS),
        risk: entry.risk,
        pluginId
      },
      score,
      index: i
    });
  }

  if (tokens.length > 0) {
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
  }

  return scored.slice(0, limit).map((item) => item.hit);
}

export function buildToolsByPluginId(
  refs: CatalogToolRef[]
): Map<string, string[]> {
  const toolsByPluginId = new Map<string, string[]>();

  for (const { entry, pluginId } of refs) {
    const names = toolsByPluginId.get(pluginId) ?? [];
    if (!names.includes(entry.name)) {
      names.push(entry.name);
      toolsByPluginId.set(pluginId, names);
    }
  }

  return toolsByPluginId;
}

export function resolveSelectTools(input: {
  args: SelectToolsArgs;
  previousSelected: Iterable<string>;
  toolsByPluginId: ReadonlyMap<string, readonly string[]>;
  allToolNames: ReadonlySet<string>;
}): SelectToolsResolution {
  const mode: SelectToolsMode = input.args.mode === 'add' ? 'add' : 'replace';
  const previous = new Set(input.previousSelected);
  const pluginIds = input.args.pluginIds ?? [];
  const names = input.args.names ?? [];

  if (pluginIds.length === 0 && names.length === 0) {
    return selectionResult(previous, [], [], mode);
  }

  const selected = mode === 'add' ? previous : new Set<string>();
  const unknownPluginIds: string[] = [];
  const unknownNames: string[] = [];

  for (const pluginId of pluginIds) {
    const toolNames = input.toolsByPluginId.get(pluginId);
    if (!toolNames) {
      unknownPluginIds.push(pluginId);
      continue;
    }
    for (const name of toolNames) {
      selected.add(name);
    }
  }

  for (const name of names) {
    if (input.allToolNames.has(name)) {
      selected.add(name);
    } else {
      unknownNames.push(name);
    }
  }

  return selectionResult(selected, unknownNames, unknownPluginIds, mode);
}

export function computeExposedBusinessTools(input: {
  mode: ToolDiscoveryMode;
  threshold: number;
  businessTools: ToolCatalogEntry[];
  selectedNames: ReadonlySet<string>;
}): ToolCatalogEntry[] {
  const progressive =
    input.mode === 'always' ||
    (input.mode === 'auto' && input.businessTools.length > input.threshold);

  return progressive
    ? input.businessTools.filter((tool) => input.selectedNames.has(tool.name))
    : input.businessTools;
}

function selectionResult(
  selected: ReadonlySet<string>,
  unknownNames: string[],
  unknownPluginIds: string[],
  mode: SelectToolsMode
): SelectToolsResolution {
  const selectedNames = [...selected];
  return {
    selected: selectedNames,
    unknownNames,
    unknownPluginIds,
    exposedBusinessToolCount: selectedNames.length,
    mode
  };
}
