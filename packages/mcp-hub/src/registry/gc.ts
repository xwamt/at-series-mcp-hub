import fs from 'node:fs/promises';
import path from 'node:path';
import type { HostApp } from '../protocol/index';
import { bridgesDirForHostApp } from '../protocol/paths';

export const DEFAULT_STALE_BRIDGE_RECORD_MS = 90_000;
export const DEFAULT_ORPHAN_TMP_AGE_MS = 10 * 60_000;

export interface GcDeadBridgeRecordsOptions {
  hostApp: HostApp | string;
  home?: string;
  /** Optional filter: only remove `.json` records owned by this pluginId. */
  pluginId?: string;
  /** Age threshold for stale `.json` records (default 90_000 ms). */
  staleMs?: number;
  /** Age threshold for orphan `.*.tmp` files (default 600_000 ms). */
  orphanTmpAgeMs?: number;
  now?: number;
  /** Test hook replacing `process.kill(pid, 0)`. */
  isPidAlive?: (pid: number) => boolean;
}

export interface GcDeadBridgeRecordsResult {
  removedRecords: string[];
  removedTmpFiles: string[];
}

/**
 * Signal-0 liveness probe. `ESRCH` means dead; `EPERM` means the pid exists
 * but belongs to another user (alive). Non-positive / non-integer pids are
 * treated as dead without signaling process groups.
 */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

function isOrphanTmpFilename(name: string): boolean {
  return name.startsWith('.') && name.endsWith('.tmp');
}

/**
 * Garbage-collect stale dead-PID bridge `.json` records and aged orphan
 * `.*.tmp` files under `~/.at-series/bridges/<hostApp>/`.
 */
export async function gcDeadBridgeRecords(
  options: GcDeadBridgeRecordsOptions
): Promise<GcDeadBridgeRecordsResult> {
  const staleMs = options.staleMs ?? DEFAULT_STALE_BRIDGE_RECORD_MS;
  const orphanTmpAgeMs = options.orphanTmpAgeMs ?? DEFAULT_ORPHAN_TMP_AGE_MS;
  const now = options.now ?? Date.now();
  const checkAlive = options.isPidAlive ?? isProcessAlive;
  const dir = bridgesDirForHostApp(options.hostApp, options.home);

  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { removedRecords: [], removedTmpFiles: [] };
    }
    throw err;
  }

  const removedRecords: string[] = [];
  const removedTmpFiles: string[] = [];

  for (const name of entries) {
    const filePath = path.join(dir, name);
    if (isOrphanTmpFilename(name)) {
      try {
        const stat = await fs.stat(filePath);
        if (now - stat.mtimeMs > orphanTmpAgeMs) {
          await fs.unlink(filePath);
          removedTmpFiles.push(name);
        }
      } catch {
        // Disappeared or unreadable — ignore.
      }
      continue;
    }

    if (path.extname(name).toLowerCase() !== '.json') {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(await fs.readFile(filePath, 'utf8'));
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      continue;
    }

    const rec = parsed as {
      pluginId?: unknown;
      pid?: unknown;
      updatedAt?: unknown;
    };
    if (options.pluginId !== undefined && rec.pluginId !== options.pluginId) {
      continue;
    }
    if (
      typeof rec.updatedAt !== 'number' ||
      !Number.isFinite(rec.updatedAt) ||
      now - rec.updatedAt <= staleMs
    ) {
      continue;
    }
    if (typeof rec.pid !== 'number' || !Number.isFinite(rec.pid)) {
      continue;
    }
    if (checkAlive(rec.pid)) {
      continue;
    }

    try {
      await fs.unlink(filePath);
      removedRecords.push(name);
    } catch {
      // Already removed or contended.
    }
  }

  return { removedRecords, removedTmpFiles };
}
