import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { uuid } from '@env/crypto';
import { Logger } from '../../system/logger';
import { createMcpServer } from './server';

export interface HttpTransportInfo {
  httpServer: Server<typeof IncomingMessage, typeof ServerResponse>;
  hostName: string;
  port: number;
  url: string;
  mcpUrl: string;
  sseUrl: string;
  shutdown: () => Promise<void>;
}

interface McpSessionOptions {
  name?: string;
  version?: string;
}

interface McpSession {
  transport: StreamableHTTPServerTransport | SSEServerTransport;
  server: McpServer;
}

interface RebindingProtection {
  allowedHosts: string[];
  allowedOrigins: string[];
}

export async function createHttpTransport(
  port = 0,
  hostName = '127.0.0.1',
  mcpCallback: (server: McpServer) => void,
  options?: { mcp?: McpSessionOptions },
): Promise<HttpTransportInfo> {
  const sessions = new Map<string, McpSession>();
  let rebinding: RebindingProtection | undefined;

  const httpServer = createServer(async (req, res) => {
    Logger.log(`HTTP ${req.method} ${req.url}`);

    // Handle SSE connection route
    if (req.url === '/sse') {
      if (req.method === 'GET') {
        await handleSSEConnection(req, res, mcpCallback, sessions, rebinding, options?.mcp);
        return;
      }
      res.statusCode = 405;
      res.end('Method not allowed for SSE connection endpoint');
      return;
    }

    // Handle SSE message route
    if (req.url?.startsWith('/sse/messages')) {
      if (req.method === 'POST') {
        await handleSSEMessage(req, res, sessions);
        return;
      }
      res.statusCode = 405;
      res.end('Method not allowed for SSE message endpoint');
      return;
    }

    // Handle MCP route
    if (req.url === '/mcp') {
      if (req.method === 'POST') {
        await handleStreamableRequest(req, res, mcpCallback, sessions, rebinding, options?.mcp);
        return;
      }

      if (req.method === 'GET' || req.method === 'DELETE') {
        await handleRequest(req, res, sessions);
        return;
      }

      res.statusCode = 400;
      res.end('Invalid request');
      return;
    }

    // Unknown route
    res.statusCode = 404;
    res.end('Not found');
  });

  const shutdown = async () => {
    // Close all active sessions first so their transports release handles,
    // then shut the HTTP server once no session keeps the socket alive.
    const closers = Array.from(sessions.values()).map(async ({ transport, server }) => {
      try {
        await transport.close();
      } catch (ex) {
        debugger;
        Logger.error(ex as Error, 'Failed to close MCP transport');
      }
      try {
        await server.close();
      } catch (ex) {
        debugger;
        Logger.error(ex as Error, 'Failed to close MCP server');
      }
    });
    await Promise.allSettled(closers);
    sessions.clear();

    await new Promise<void>(resolve => {
      httpServer.close(() => resolve());
    });
  };

  return new Promise((resolve, reject) => {
    try {
      let listening = false;
      httpServer.on('error', ex => {
        // Pre-listen failures (e.g. EADDRINUSE) reject the start promise so the
        // caller can react; runtime errors after listen() resolved are logged
        // only, since the promise is already settled.
        if (!listening) {
          reject(ex);
          return;
        }
        debugger;
        Logger.error(ex, 'MCP HTTP server error');
      });

      // Let the OS assign an available port by listening on port 0
      httpServer.listen(port, hostName, () => {
        listening = true;
        const address = httpServer.address();
        if (address == null || typeof address === 'string') {
          reject(new Error('Failed to get server address'));
          return;
        }

        const serverUrl = `http://${hostName}:${address.port}`;
        rebinding = {
          allowedHosts: [
            `${hostName}:${address.port}`,
            `localhost:${address.port}`,
            `127.0.0.1:${address.port}`,
            `[::1]:${address.port}`,
          ],
          allowedOrigins: [
            serverUrl,
            `http://localhost:${address.port}`,
            `http://127.0.0.1:${address.port}`,
            `http://[::1]:${address.port}`,
          ],
        };

        Logger.log(`MCP HTTP server listening on ${serverUrl}`);
        resolve({
          httpServer,
          hostName,
          port: address.port,
          url: serverUrl,
          mcpUrl: `${serverUrl}/mcp`,
          sseUrl: `${serverUrl}/sse`,
          shutdown,
        });
      });
    } catch (ex) {
      reject(ex as Error);
    }
  });
}

/**
 * Handles POST requests against the streamable HTTP transport endpoint.
 * Reuses an existing session if the request carries a valid `mcp-session-id`
 * header, otherwise accepts a JSON-RPC `initialize` request and spins up a
 * fresh McpServer/StreamableHTTPServerTransport pair.
 */
async function handleStreamableRequest(
  req: IncomingMessage,
  res: ServerResponse,
  mcpCallback: (server: McpServer) => void,
  sessions: Map<string, McpSession>,
  rebinding: RebindingProtection | undefined,
  mcpOptions: McpSessionOptions | undefined,
) {
  // Parse request body first for all requests
  const bodyString = await parseRequestBody(req);
  let bodyData: any;

  try {
    bodyData = JSON.parse(bodyString);
  } catch (_error) {
    res.statusCode = 400;
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32700,
          message: 'Parse error: Invalid JSON',
        },
        id: null,
      }),
    );
    return;
  }

  // Check for existing session ID
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId) {
    // Reuse existing transport
    const existing = sessions.get(sessionId);
    if (!existing || !(existing.transport instanceof StreamableHTTPServerTransport)) {
      res.statusCode = 400;
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Bad Request: No valid session ID provided',
          },
          id: null,
        }),
      );
      return;
    }
    await existing.transport.handleRequest(req, res, bodyData);
    return;
  }

  if (req.method === 'POST' && isInitializeRequest(bodyData)) {
    const server = createMcpServer(mcpOptions?.name, mcpOptions?.version, mcpCallback);

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => uuid(),
      enableDnsRebindingProtection: rebinding != null,
      allowedHosts: rebinding?.allowedHosts,
      allowedOrigins: rebinding?.allowedOrigins,
      onsessioninitialized: sid => {
        sessions.set(sid, { transport, server });
      },
    });

    // Tear down the paired McpServer when the transport closes so session
    // teardown (client disconnect, explicit DELETE, shutdown) does not leak.
    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid) sessions.delete(sid);
      void server.close().catch(ex => {
        debugger;
        Logger.error(ex as Error, 'Failed to close MCP server on transport close');
      });
    };

    // Connect to the MCP server first, then handle the request
    await server.connect(transport);
    await transport.handleRequest(req, res, bodyData);
    return;
  }

  res.statusCode = 400;
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32600,
        message: 'Bad Request: Invalid request method',
      },
      id: null,
    }),
  );
}

/**
 * Handles GET/DELETE requests against the streamable HTTP transport endpoint
 * by routing them to the transport associated with the request's session id.
 */
async function handleRequest(req: IncomingMessage, res: ServerResponse, sessions: Map<string, McpSession>) {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  const existing = sessionId ? sessions.get(sessionId) : undefined;
  if (!existing || !(existing.transport instanceof StreamableHTTPServerTransport)) {
    res.statusCode = 400;
    res.end('Invalid or missing session ID');
    return;
  }

  return existing.transport.handleRequest(req, res);
}

/**
 * Handles SSE connection establishment (GET /sse) by creating a new
 * SSEServerTransport bound to the response stream and pairing it with a
 * fresh McpServer. The pair is tracked by session id and torn down when the
 * client disconnects.
 */
async function handleSSEConnection(
  _req: IncomingMessage,
  res: ServerResponse,
  mcpCallback: (server: McpServer) => void,
  sessions: Map<string, McpSession>,
  rebinding: RebindingProtection | undefined,
  mcpOptions: McpSessionOptions | undefined,
) {
  Logger.log('SSE connection request received');

  // Create a new SSE transport with the messaging endpoint
  // The SSEServerTransport constructor takes (endpoint, response, options)
  const transport = new SSEServerTransport('/sse/messages', res, {
    enableDnsRebindingProtection: rebinding != null,
    allowedHosts: rebinding?.allowedHosts,
    allowedOrigins: rebinding?.allowedOrigins,
  });

  // Get the session ID from the transport (it should be generated automatically)
  const sessionId = transport.sessionId;

  if (!sessionId) {
    res.statusCode = 500;
    res.end('Failed to generate session ID');
    return;
  }

  // Create and configure MCP server
  const server = createMcpServer(mcpOptions?.name, mcpOptions?.version, mcpCallback);
  sessions.set(sessionId, { transport, server });

  // Connect to the MCP server
  await server.connect(transport);

  // Tear down both the transport-bookkeeping entry and the paired McpServer
  // when the underlying response closes so we do not leak a server per client.
  res.on('close', () => {
    Logger.log(`SSE connection closed for session ${sessionId}`);
    sessions.delete(sessionId);
    void server.close().catch(ex => {
      debugger;
      Logger.error(ex as Error, 'Failed to close MCP server on SSE close');
    });
  });
}

/**
 * Handles SSE message requests (POST /sse/messages) by forwarding the raw
 * request to the transport identified by the `sessionId` query parameter.
 * The transport is responsible for parsing the request body.
 */
async function handleSSEMessage(req: IncomingMessage, res: ServerResponse, sessions: Map<string, McpSession>) {
  Logger.log('SSE message request received');

  // Get session ID from query parameter (SSE client automatically adds this)
  const url = new URL(req.url!, `http://${req.headers.host}`);
  const sessionId = url.searchParams.get('sessionId');

  const existing = sessionId ? sessions.get(sessionId) : undefined;
  if (!existing || !(existing.transport instanceof SSEServerTransport)) {
    res.statusCode = 400;
    res.end(JSON.stringify({ message: 'Bad session id.' }));
    return;
  }

  // Let the transport handle body parsing.
  await existing.transport.handlePostMessage(req, res);
}

/**
 * Parses the request body from an IncomingMessage.
 * @param req The IncomingMessage object.
 * @returns A promise that resolves to the parsed body as a string.
 */
async function parseRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    req.on('data', d => chunks.push(d));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      resolve(body);
    });
    req.on('error', reject);
  });
}
