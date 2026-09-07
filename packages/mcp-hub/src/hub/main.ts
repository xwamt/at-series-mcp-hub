import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema
} from '@modelcontextprotocol/sdk/types.js';
import { MCP_SERVER_DISPLAY_NAME } from '../protocol/index';
import { toMcpToolDescriptors } from './annotations';
import { resolveHostAppFromEnv } from './hostApp';
import {
  installHubProcessLifecycle,
  isDeadStdioError
} from './lifecycle';
import { createHubRuntime, type HubRuntime } from './server';

declare const __HUB_VERSION__: string;

async function main(): Promise<void> {
  const hostApp = resolveHostAppFromEnv(process.env);
  const hubVersion =
    typeof __HUB_VERSION__ === 'string' && __HUB_VERSION__.length > 0
      ? __HUB_VERSION__
      : '0.0.0-dev';

  let mcpServer: McpServer | undefined;
  let runtime: HubRuntime | undefined;

  installHubProcessLifecycle({
    process,
    onShutdown: async () => {
      await runtime?.close();
      await mcpServer?.close();
    }
  });

  runtime = await createHubRuntime({
    hostApp,
    hubVersion,
    onToolsListChanged: () => {
      if (!mcpServer) {
        return;
      }
      try {
        // SDK McpServer.sendToolListChanged → notifications/tools/list_changed
        mcpServer.sendToolListChanged();
      } catch {
        // Client may not be connected yet; ignore.
      }
    }
  });

  mcpServer = new McpServer({
    name: MCP_SERVER_DISPLAY_NAME,
    version: hubVersion
  });

  mcpServer.server.registerCapabilities({
    tools: { listChanged: true }
  });

  mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: toMcpToolDescriptors(await runtime!.listToolsForMcp()) };
  });

  mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args =
      request.params.arguments && typeof request.params.arguments === 'object'
        ? (request.params.arguments as Record<string, unknown>)
        : {};
    return runtime!.callTool(name, args);
  });

  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
}

main().catch((err) => {
  if (!isDeadStdioError(err)) {
    try {
      console.error(err);
    } catch {
      // stdout/stderr already gone
    }
    process.exit(1);
  }
  process.exit(0);
});
