import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { installHubProcessLifecycle } from '../src/hub/lifecycle';

type ProcessListener = (...args: unknown[]) => void;

function createHost(options?: { stderrWrite?: (chunk: string) => boolean }) {
  const stdin = new EventEmitter();
  const stdout = new EventEmitter();
  const stderrWrites: string[] = [];
  const stderr = Object.assign(new EventEmitter(), {
    write(chunk: string): boolean {
      if (options?.stderrWrite) {
        return options.stderrWrite(chunk);
      }
      stderrWrites.push(String(chunk));
      return true;
    }
  });
  const listeners = new Map<string, ProcessListener[]>();
  const exitCodes: number[] = [];
  let shutdownCount = 0;

  const proc = {
    stdin,
    stdout,
    stderr,
    on(event: string, listener: ProcessListener) {
      const list = listeners.get(event) ?? [];
      list.push(listener);
      listeners.set(event, list);
      return proc;
    },
    exit(code?: number) {
      exitCodes.push(code ?? 0);
    }
  };

  installHubProcessLifecycle({
    process: proc,
    onShutdown: async () => {
      shutdownCount += 1;
    }
  });

  function emitProcess(event: string, ...args: unknown[]): void {
    for (const listener of listeners.get(event) ?? []) {
      listener(...args);
    }
  }

  return {
    stdin,
    stdout,
    stderr,
    stderrWrites,
    exitCodes,
    emitProcess,
    shutdownCount: () => shutdownCount
  };
}

function epipe(): NodeJS.ErrnoException {
  const err = new Error('write EPIPE') as NodeJS.ErrnoException;
  err.code = 'EPIPE';
  return err;
}

async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('installHubProcessLifecycle', () => {
  it('shuts down and exits 0 when stdin ends (MCP client gone)', async () => {
    const host = createHost();

    host.stdin.emit('end');
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
  });

  it('shuts down and exits 0 when stdin closes', async () => {
    const host = createHost();

    host.stdin.emit('close');
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
  });

  it('exits 0 on stdout EPIPE without writing stderr (no exception loop)', async () => {
    const host = createHost();

    host.stdout.emit('error', epipe());
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
    expect(host.stderrWrites).toEqual([]);
  });

  it('exits 0 on uncaughtException EPIPE without writing stderr', async () => {
    const host = createHost();

    host.emitProcess('uncaughtException', epipe());
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
    expect(host.stderrWrites).toEqual([]);
  });

  it('logs a non-stdio uncaughtException and keeps the process alive', async () => {
    const host = createHost();

    host.emitProcess('uncaughtException', new Error('catalog refresh failed'));
    await settled();

    expect(host.exitCodes).toEqual([]);
    expect(host.shutdownCount()).toBe(0);
    expect(host.stderrWrites.some((line) => line.includes('catalog refresh failed'))).toBe(
      true
    );
  });

  it('runs shutdown only once when stdin end fires twice', async () => {
    const host = createHost();

    host.stdin.emit('end');
    host.stdin.emit('end');
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
  });

  it('exits 0 instead of looping when logging an exception itself hits EPIPE', async () => {
    const host = createHost({
      stderrWrite: () => {
        throw epipe();
      }
    });

    host.emitProcess('uncaughtException', new Error('something else'));
    await settled();

    expect(host.shutdownCount()).toBe(1);
    expect(host.exitCodes).toEqual([0]);
  });

  it('bundled hub.js exits 0 when stdin closes despite fs.watch keeping the loop alive', async () => {
    const hubJs = path.join(__dirname, '../dist/hub.js');
    await fs.access(hubJs);
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'at-hub-life-'));
    const child = spawn(process.execPath, [hubJs], {
      env: {
        ...process.env,
        HOME: home,
        AT_SERIES_HOST_APP: 'cursor'
      },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const exited = new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error('hub.js did not exit after stdin close'));
      }, 8000);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code);
      });
    });
    child.stdin.end();
    try {
      expect(await exited).toBe(0);
    } finally {
      await fs.rm(home, { recursive: true, force: true });
    }
  });
});
