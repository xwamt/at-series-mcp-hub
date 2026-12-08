import { describe, expect, it } from 'vitest';
import { orderBridgesForTool, type HealthyBridge } from '../src/hub/aggregate';
import {
  buildListTargetsResult,
  sanitizeBridgeTargets,
  sanitizeEndpoint
} from '../src/hub/targets';
import {
  AT_SERIES_BRIDGE_PROTOCOL_VERSION,
  MAX_BRIDGE_TARGETS,
  type BridgeRegistryRecord,
  type BridgeTargetSummary
} from '../src/protocol/index';

function makeBridge(
  overrides: Partial<BridgeRegistryRecord> & {
    connectedTargets?: number;
    targets?: BridgeTargetSummary[];
    targetsTruncated?: boolean;
  } = {}
): HealthyBridge {
  const {
    connectedTargets = 0,
    targets,
    targetsTruncated,
    ...recordOverrides
  } = overrides;
  return {
    record: {
      protocolVersion: AT_SERIES_BRIDGE_PROTOCOL_VERSION,
      bridgeId: 'bridge-1',
      pluginId: 'at.terminal',
      pluginDisplayName: 'AT Terminal',
      pluginVersion: '0.3.0',
      hostApp: 'cursor',
      port: 41001,
      token: 't'.repeat(32),
      pid: 1001,
      updatedAt: 1000,
      tools: [],
      ...recordOverrides
    },
    tools: [],
    connectedTargets,
    targets,
    targetsTruncated
  };
}

describe('sanitizeEndpoint', () => {
  it('strips userinfo, query, and hash from URL endpoints', () => {
    expect(
      sanitizeEndpoint(
        'https://admin:s3cr3t@grafana.internal:8443/sub/path?token=xyz#frag'
      )
    ).toBe('https://grafana.internal:8443/sub/path');
    expect(sanitizeEndpoint('https://user:pw@nacos.local:8848/')).toBe(
      'https://nacos.local:8848'
    );
  });

  it('strips credentials and queries from bare host:port endpoints', () => {
    expect(sanitizeEndpoint('root:secret@10.0.0.5:3306?ssl=true')).toBe(
      '10.0.0.5:3306'
    );
    expect(sanitizeEndpoint('192.168.1.10:22')).toBe('192.168.1.10:22');
  });

  it('clamps overly long endpoints to 128 chars', () => {
    const longHost = `https://${'a'.repeat(200)}.example.com`;
    expect(sanitizeEndpoint(longHost)?.length).toBe(128);
  });
});

describe('sanitizeBridgeTargets', () => {
  it('treats non-array targets as undefined (unreported)', () => {
    expect(sanitizeBridgeTargets(undefined)).toEqual({
      targets: undefined,
      truncated: false
    });
    expect(sanitizeBridgeTargets({ not: 'array' })).toEqual({
      targets: undefined,
      truncated: false
    });
  });

  it('preserves empty array as reported empty', () => {
    expect(sanitizeBridgeTargets([])).toEqual({
      targets: [],
      truncated: false
    });
  });

  it('drops malformed entries, strips secret meta keys, and clamps strings', () => {
    const { targets, truncated } = sanitizeBridgeTargets([
      null,
      { id: '', name: 'x', kind: 'ssh', state: 'connected' },
      { id: '1', name: 'x', kind: 'ssh', state: 'unknown' },
      {
        id: 't-1',
        name: 'A'.repeat(200),
        kind: ' MySQL ',
        state: 'connected',
        endpoint: 'https://user:pass@db.example.com:3306/?token=secret',
        active: true,
        meta: {
          password: 'leak',
          api_key: 'leak',
          database: 'orders',
          assetId: 'a1',
          k3: 3,
          k4: true,
          k5: 'v5',
          k6: 'v6',
          k7: 'over-limit',
          ignoredObj: { nested: true }
        }
      }
    ]);

    expect(truncated).toBe(false);
    expect(targets).toHaveLength(1);
    expect(targets![0]).toEqual({
      id: 't-1',
      name: 'A'.repeat(128),
      kind: 'mysql',
      state: 'connected',
      endpoint: 'https://db.example.com:3306',
      active: true,
      meta: {
        database: 'orders',
        assetId: 'a1',
        k3: 3,
        k4: true,
        k5: 'v5',
        k6: 'v6'
      }
    });
  });

  it('caps at 50 entries prioritizing active > connected > configured', () => {
    const raw: BridgeTargetSummary[] = [];
    for (let i = 0; i < 40; i++) {
      raw.push({
        id: `cfg-${i}`,
        name: `Configured ${i}`,
        kind: 'ssh',
        state: 'configured'
      });
    }
    for (let i = 0; i < 15; i++) {
      raw.push({
        id: `conn-${i}`,
        name: `Connected ${i}`,
        kind: 'ssh',
        state: 'connected'
      });
    }
    raw.push({
      id: 'active-1',
      name: 'Active One',
      kind: 'mysql',
      state: 'connected',
      active: true
    });

    const { targets, truncated } = sanitizeBridgeTargets(raw);
    expect(truncated).toBe(true);
    expect(targets).toHaveLength(MAX_BRIDGE_TARGETS);
    expect(targets![0]!.id).toBe('active-1');
    expect(targets!.filter((t) => t.state === 'connected')).toHaveLength(16);
    expect(targets!.filter((t) => t.state === 'configured')).toHaveLength(34);
  });
});

describe('buildListTargetsResult', () => {
  it('ranks connected/active first, deduplicates configured across windows, and keeps per-window connected sessions', () => {
    const jsBridge = makeBridge({
      bridgeId: 'b-js',
      pluginId: 'at.jumpserver',
      pluginDisplayName: 'AT JumpServer Terminal',
      connectedTargets: 1,
      targets: [
        {
          id: 'term-js-1',
          name: 'PROD-mysql-从',
          kind: 'mysql',
          state: 'connected',
          active: true,
          endpoint: 'prod-ro.rds.example.com',
          meta: { assetId: 'asset-ro' }
        }
      ]
    });

    const dbWindowLow = makeBridge({
      bridgeId: 'b-db-1',
      pluginId: 'at.database',
      pluginDisplayName: 'AT Database',
      connectedTargets: 0,
      updatedAt: 1000,
      targets: [
        {
          id: 'db-local',
          name: '本地MySQL (old)',
          kind: 'mysql',
          state: 'configured',
          endpoint: '192.168.99.90:3306'
        }
      ]
    });

    const dbWindowHigh = makeBridge({
      bridgeId: 'b-db-2',
      pluginId: 'at.database',
      pluginDisplayName: 'AT Database',
      connectedTargets: 0,
      updatedAt: 2000,
      targets: [
        {
          id: 'db-local',
          name: '本地MySQL',
          kind: 'mysql',
          state: 'configured',
          endpoint: '192.168.99.90:3306'
        }
      ]
    });

    const termWin1 = makeBridge({
      bridgeId: 'b-term-1',
      pluginId: 'at.terminal',
      pluginDisplayName: 'AT Terminal',
      connectedTargets: 1,
      targets: [
        {
          id: 'sess-a',
          name: 'app-node-1',
          kind: 'ssh',
          state: 'connected'
        }
      ]
    });
    const termWin2 = makeBridge({
      bridgeId: 'b-term-2',
      pluginId: 'at.terminal',
      pluginDisplayName: 'AT Terminal',
      connectedTargets: 1,
      targets: [
        {
          id: 'sess-a',
          name: 'app-node-1',
          kind: 'ssh',
          state: 'connected'
        }
      ]
    });

    const grafanaLegacy = makeBridge({
      bridgeId: 'b-graf',
      pluginId: 'at.grafana',
      pluginDisplayName: 'AT Grafana',
      targets: undefined
    });

    const nacosEmpty = makeBridge({
      bridgeId: 'b-nacos',
      pluginId: 'at.nacos',
      pluginDisplayName: 'AT Nacos',
      targets: []
    });

    const result = buildListTargetsResult({
      hostApp: 'antigravity-ide',
      updatedAt: 5000,
      healthy: [
        dbWindowLow,
        dbWindowHigh,
        jsBridge,
        termWin1,
        termWin2,
        grafanaLegacy,
        nacosEmpty
      ]
    });

    expect(result.hostApp).toBe('antigravity-ide');
    expect(result.updatedAt).toBe(5000);
    expect(result.truncated).toBe(false);
    expect(result.providersWithoutTargetReport).toEqual([
      { pluginId: 'at.grafana', pluginDisplayName: 'AT Grafana' }
    ]);

    expect(result.targets.map((t) => `${t.pluginId}:${t.bridgeId}:${t.id}`)).toEqual([
      'at.jumpserver:b-js:term-js-1',
      'at.terminal:b-term-1:sess-a',
      'at.terminal:b-term-2:sess-a',
      'at.database:b-db-2:db-local'
    ]);
    expect(result.targets[3]!.name).toBe('本地MySQL');
  });

  it('filters by pluginId, kind, state, and query', () => {
    const healthy = [
      makeBridge({
        bridgeId: 'b-js',
        pluginId: 'at.jumpserver',
        pluginDisplayName: 'AT JumpServer Terminal',
        connectedTargets: 1,
        targets: [
          {
            id: 't1',
            name: 'PROD-mysql-从',
            kind: 'mysql',
            state: 'connected',
            meta: { cluster: 'eu-ro' }
          }
        ]
      }),
      makeBridge({
        bridgeId: 'b-db',
        pluginId: 'at.database',
        pluginDisplayName: 'AT Database',
        targets: [
          {
            id: 'd1',
            name: '本地MySQL',
            kind: 'mysql',
            state: 'configured',
            endpoint: '192.168.99.90:3306'
          },
          {
            id: 'd2',
            name: '本地Redis',
            kind: 'redis',
            state: 'configured',
            endpoint: '192.168.99.90:6379'
          }
        ]
      }),
      makeBridge({
        bridgeId: 'b-graf',
        pluginId: 'at.grafana',
        pluginDisplayName: 'AT Grafana',
        targets: undefined
      })
    ];

    expect(
      buildListTargetsResult({
        hostApp: 'cursor',
        healthy,
        filters: { kind: 'MYSQL', state: 'connected' }
      }).targets.map((t) => t.id)
    ).toEqual(['t1']);

    const byPlugin = buildListTargetsResult({
      hostApp: 'cursor',
      healthy,
      filters: { pluginId: 'at.database', query: '6379' }
    });
    expect(byPlugin.targets.map((t) => t.id)).toEqual(['d2']);
    expect(byPlugin.providersWithoutTargetReport).toEqual([]);

    expect(
      buildListTargetsResult({
        hostApp: 'cursor',
        healthy,
        filters: { query: 'eu-ro' }
      }).targets.map((t) => t.id)
    ).toEqual(['t1']);
  });
});

describe('orderBridgesForTool target-aware routing', () => {
  it('prefers the bridge owning the target id in args over higher connectedTargets bridges', () => {
    const toolDef = {
      name: 'run_remote_command',
      title: 'Run',
      description: 'Run',
      risk: 'exec' as const,
      inputSchema: { type: 'object', properties: {} }
    };
    const winA = makeBridge({
      bridgeId: 'win-a',
      connectedTargets: 5,
      updatedAt: 9000,
      targets: [{ id: 'term-a', name: 'A', kind: 'ssh', state: 'connected' }]
    });
    winA.tools = [toolDef];

    const winB = makeBridge({
      bridgeId: 'win-b',
      connectedTargets: 3,
      updatedAt: 8000,
      targets: [{ id: 'term-b', name: 'B', kind: 'ssh', state: 'connected' }]
    });
    winB.tools = [toolDef];

    const winC = makeBridge({
      bridgeId: 'win-c',
      connectedTargets: 1,
      updatedAt: 1000,
      targets: [
        {
          id: 'term-c',
          name: 'C',
          kind: 'ssh',
          state: 'connected',
          meta: { serverId: 'srv-c' }
        }
      ]
    });
    winC.tools = [toolDef];

    const orderedById = orderBridgesForTool('run_remote_command', [winA, winB, winC], {
      terminalId: 'term-c',
      command: 'uptime'
    });
    expect(orderedById.map((b) => b.record.bridgeId)).toEqual([
      'win-c',
      'win-a',
      'win-b'
    ]);

    const orderedByMeta = orderBridgesForTool(
      'run_remote_command',
      [winA, winB, winC],
      { serverId: 'srv-c', command: 'uptime' }
    );
    expect(orderedByMeta[0]!.record.bridgeId).toBe('win-c');
  });
});
