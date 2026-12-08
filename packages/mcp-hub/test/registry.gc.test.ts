import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AT_SERIES_BRIDGE_PROTOCOL_VERSION } from '../src/protocol/index';
import { bridgesDirForHostApp } from '../src/protocol/paths';
import { gcDeadBridgeRecords, isProcessAlive } from '../src/registry/gc';

describe('gcDeadBridgeRecords', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length > 0) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  async function makeHome(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-gc-'));
    dirs.push(dir);
    return dir;
  }

  function bridgeJson(overrides: Record<string, unknown>) {
    return JSON.stringify({
      protocolVersion: AT_SERIES_BRIDGE_PROTOCOL_VERSION,
      bridgeId: 'b1',
      pluginId: 'at.terminal',
      pluginDisplayName: 'AT Terminal',
      pluginVersion: '0.3.7',
      hostApp: 'cursor',
      port: 41001,
      token: 't'.repeat(32),
      pid: 999_999,
      updatedAt: 1_000,
      tools: [],
      ...overrides
    });
  }

  it('removes stale dead-PID records and aged orphan .tmp files while preserving live/fresh files', async () => {
    const home = await makeHome();
    const dir = bridgesDirForHostApp('cursor', home);
    await fs.mkdir(dir, { recursive: true });
    const now = 1_000_000;

    await fs.writeFile(
      path.join(dir, 'dead-stale.json'),
      bridgeJson({ bridgeId: 'dead-stale', pid: 444_444, updatedAt: now - 120_000 }),
      'utf8'
    );
    await fs.writeFile(
      path.join(dir, 'live-stale.json'),
      bridgeJson({ bridgeId: 'live-stale', pid: 111_111, updatedAt: now - 120_000 }),
      'utf8'
    );
    await fs.writeFile(
      path.join(dir, 'dead-fresh.json'),
      bridgeJson({ bridgeId: 'dead-fresh', pid: 444_444, updatedAt: now - 10_000 }),
      'utf8'
    );
    await fs.writeFile(path.join(dir, '.orphan.json.1.abcd.tmp'), 'partial', 'utf8');
    const oldTmp = path.join(dir, '.old.json.1.abcd.tmp');
    await fs.writeFile(oldTmp, 'partial', 'utf8');
    const oldTime = new Date(now - 700_000);
    await fs.utimes(oldTmp, oldTime, oldTime);

    const res = await gcDeadBridgeRecords({
      hostApp: 'cursor',
      home,
      now,
      isPidAlive: (pid) => pid === 111_111
    });

    expect(res.removedRecords).toEqual(['dead-stale.json']);
    expect(res.removedTmpFiles).toEqual(['.old.json.1.abcd.tmp']);

    const remaining = (await fs.readdir(dir)).sort();
    expect(remaining).toEqual([
      '.orphan.json.1.abcd.tmp',
      'dead-fresh.json',
      'live-stale.json'
    ]);
  });

  it('reports current process pid as alive and negative/zero pids as dead', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(0)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);
  });
});
