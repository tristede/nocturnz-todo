import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { AccessError } from './auth.js';
import { READ, SCOPES } from './config.js';
import { registerPanel } from './panel.js';
import { createMcpServer } from './tools.js';

export function createApp(config, authenticate, repository) {
  const app = express();
  app.disable('x-powered-by');
  const metadataPath = '/.well-known/oauth-protected-resource/mcp';
  const metadataUrl = config.origin + metadataPath;
  const metadata = {
    resource: config.resource, authorization_servers: [config.issuer],
    bearer_methods_supported: ['header'], scopes_supported: SCOPES, resource_name: 'NZ Todo · Bac à sable',
  };

  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    });
    if (req.get('origin') && req.get('origin') !== config.origin) return res.sendStatus(403);
    return next();
  });
  app.get([metadataPath, '/.well-known/oauth-protected-resource'], (_req, res) => res.json(metadata));
  app.get('/healthz', (_req, res) => res.json({ ok: true }));

  async function mcpAuth(req, res, next) {
    const header = req.get('authorization') || '';
    const match = /^Bearer ([^\s,]+)$/i.exec(header);
    try {
      if (!match) throw new AccessError(401, 'invalid_token');
      req.actor = await authenticate(match[1], 'mcp');
      return next();
    } catch (error) {
      if (!(error instanceof AccessError)) throw error;
      if (error.status === 401 || error.code === 'insufficient_scope') {
        const failure = header || error.status !== 401 ? `, error="${error.code}"` : '';
        res.set('WWW-Authenticate', `Bearer resource_metadata="${metadataUrl}", scope="${READ}"${failure}`);
      }
      return res.status(error.status).json({ error: error.code });
    }
  }

  app.all('/mcp', mcpAuth);
  app.post('/mcp', express.json({ limit: '12kb' }), async (req, res) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    const server = createMcpServer(repository, req.actor, metadataUrl);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void server.close().catch(() => {}); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', (_req, res) => res.set('Allow', 'POST').sendStatus(405));
  registerPanel(app, config, authenticate, repository);

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof AccessError) return res.status(error.status).json({ error: error.code });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'payload_too_large' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    console.error('MCP request failed', { path: req.route?.path, type: error.name });
    return res.status(503).json({ error: 'temporarily_unavailable' });
  });
  return app;
}
