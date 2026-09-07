/**
 * MCP stdio lifecycle: the Hub must die when the IDE client does.
 *
 * A 5s health timer is unref'd, but `fs.watch` keeps the event loop alive.
 * Without stdin/EPIPE handling the process is reparented to launchd (PPID=1)
 * and — on a broken PIPE — `uncaughtException` writing stderr retriggers
 * EPIPE in a tight loop (hundreds of MB, ~90% CPU per orphan).
 */

const DEAD_STDIO_CODES = new Set([
  'EPIPE',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_PREMATURE_CLOSE'
]);

export type HubLifecycleProcess = {
  stdin: NodeJS.EventEmitter;
  stdout: NodeJS.EventEmitter;
  stderr: NodeJS.EventEmitter & {
    write: (chunk: string) => unknown;
  };
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  exit(code?: number): void;
};

export type InstallHubProcessLifecycleOptions = {
  process: HubLifecycleProcess;
  onShutdown: () => Promise<void>;
};

export function isDeadStdioError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const code = (err as NodeJS.ErrnoException).code;
  return typeof code === 'string' && DEAD_STDIO_CODES.has(code);
}

export function installHubProcessLifecycle(
  options: InstallHubProcessLifecycleOptions
): void {
  const proc = options.process;
  let shuttingDown = false;

  const shutdownAndExit = (code: number): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    void options
      .onShutdown()
      .catch(() => undefined)
      .finally(() => {
        proc.exit(code);
      });
  };

  const onClientGone = (): void => {
    shutdownAndExit(0);
  };

  const onStreamError = (err: unknown): void => {
    if (isDeadStdioError(err)) {
      onClientGone();
    }
  };

  proc.stdin.on('end', onClientGone);
  proc.stdin.on('close', onClientGone);
  proc.stdin.on('error', onStreamError);
  proc.stdout.on('error', onStreamError);
  proc.stderr.on('error', onStreamError);

  const logSafely = (message: string): void => {
    try {
      proc.stderr.write(message);
    } catch (err) {
      if (isDeadStdioError(err)) {
        onClientGone();
      }
    }
  };

  proc.on('uncaughtException', (err: unknown) => {
    if (isDeadStdioError(err)) {
      onClientGone();
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    logSafely(`[at-series-hub] error: uncaught exception: ${message}\n`);
  });

  proc.on('unhandledRejection', (reason: unknown) => {
    if (isDeadStdioError(reason)) {
      onClientGone();
      return;
    }
    logSafely(`[at-series-hub] error: unhandled rejection: ${String(reason)}\n`);
  });

  proc.on('SIGINT', () => {
    shutdownAndExit(0);
  });
  proc.on('SIGTERM', () => {
    shutdownAndExit(0);
  });
}
