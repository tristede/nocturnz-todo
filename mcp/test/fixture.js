import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { loadConfig, READ, WRITE } from '../config.js';
import { createAuthenticator } from '../auth.js';
import { createRepository } from '../repository.js';
import { createApp } from '../server.js';

const projectId = 'demo-nz-todo-mcp';
const clientId = 'test-chat-client';
const panelClientId = 'test-browser-client';
const panelSecret = 'test-browser-secret';

async function start(server, port) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

export async function makeFixture({ port = 0 } = {}) {
  // Validate emulator settings before initializing any Firebase client.
  const env = {
    ...process.env, MCP_FIREBASE_PROJECT: projectId, MCP_PUBLIC_ORIGIN: 'http://127.0.0.1',
    MCP_OAUTH_ISSUER: 'http://127.0.0.1', MCP_OAUTH_CLIENT_ID: clientId, MCP_PANEL_CLIENT_ID: panelClientId,
    MCP_PANEL_CLIENT_SECRET: panelSecret,
  };
  const alice = { sub: 'fixture|owner', uid: 'sandbox-owner', scopes: [READ, WRITE] };
  const bob = { sub: 'fixture|other', uid: 'sandbox-other', scopes: [READ, WRITE] };
  const reader = { sub: 'fixture|reader', uid: 'sandbox-reader', scopes: [READ] };
  const disabled = { sub: 'fixture|disabled', uid: 'sandbox-disabled', scopes: [READ, WRITE] };
  const identities = [alice, bob, reader, disabled];
  env.MCP_IDENTITIES_JSON = JSON.stringify(identities);
  env.MCP_PANEL_UID = alice.uid;
  loadConfig(env);

  const firebase = getApps().find(app => app.name === 'mcp-fixture') || initializeApp({ projectId }, 'mcp-fixture');
  const auth = getAuth(firebase);
  await Promise.all(identities.map(({ uid }) => auth.createUser({ uid, disabled: uid === disabled.uid }).catch(error => {
    if (error.code !== 'auth/uid-already-exists') throw error;
  })));
  const repository = createRepository(getFirestore(firebase));
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'fixture', alg: 'RS256', use: 'sig' };
  const codes = new Map();
  const provider = express();
  let config;
  provider.get('/.well-known/jwks.json', (_req, res) => res.json({ keys: [jwk] }));
  provider.get('/authorize', (req, res) => {
    const { redirect_uri, client_id, state, code_challenge, code_challenge_method, audience } = req.query;
    if (redirect_uri !== config.origin + '/_dev/mcp/callback' || client_id !== panelClientId ||
        code_challenge_method !== 'S256' || !code_challenge || audience !== config.resource) return res.sendStatus(400);
    const code = randomUUID();
    codes.set(code, { code_challenge, redirect_uri });
    const callback = new URL(redirect_uri);
    callback.search = new URLSearchParams({ state, code });
    return res.redirect(303, callback.href);
  });
  provider.post('/oauth/token', express.urlencoded({ extended: false }), async (req, res) => {
    const { code, redirect_uri, code_verifier, client_id, client_secret, grant_type } = req.body;
    const grant = codes.get(code);
    if (!grant || grant.redirect_uri !== redirect_uri || client_id !== panelClientId || client_secret !== panelSecret ||
        grant_type !== 'authorization_code' || typeof code_verifier !== 'string' ||
        createHash('sha256').update(code_verifier).digest('base64url') !== grant.code_challenge) return res.sendStatus(400);
    codes.delete(code);
    return res.json({ access_token: await token(alice, { client: panelClientId, scopes: READ }) });
  });
  const { createServer } = await import('node:http');
  const idp = createServer(provider);
  env.MCP_OAUTH_ISSUER = await start(idp, 0);
  const api = createServer((req, res) => app(req, res));
  env.MCP_PUBLIC_ORIGIN = await start(api, port);
  config = loadConfig(env);
  const app = createApp(config, createAuthenticator(config, auth), repository);

  async function token(user, { scopes = READ + ' ' + WRITE, client = clientId, iss = config.issuer,
    aud = config.resource, exp = '20m', gty = 'authorization_code', key = privateKey } = {}) {
    return new SignJWT({ azp: client, scope: scopes, gty })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' }).setIssuer(iss)
      .setSubject(user.sub).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(key);
  }

  return { config, env, token, alice, bob, reader, disabled, repository,
    close: async () => Promise.all([api, idp].map(server => new Promise(resolve => server.close(resolve)))),
  };
}
