import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, before, after } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { generateKeyPair } from 'jose';
import { loadConfig, READ, WRITE } from '../config.js';
import { makeFixture } from './fixture.js';

let fixture;
const connections = [];
before(async () => { fixture = await makeFixture(); });
after(async () => {
  await Promise.all(connections.map(client => client.close()));
  await fixture?.close();
});

async function client(user, options) {
  const instance = new Client({ name: 'nz-mcp-test', version: '1.0.0' });
  const token = await fixture.token(user, options);
  await instance.connect(new StreamableHTTPClientTransport(new URL(fixture.config.resource), {
    requestInit: { headers: { Authorization: 'Bearer ' + token } },
  }));
  connections.push(instance);
  return instance;
}

const call = (client, name, args = {}) => client.callTool({ name, arguments: args });
function rejected(result, code) {
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, new RegExp(code));
}
const request = (path, options) => fetch(new URL(path, fixture.config.origin), { redirect: 'manual', ...options });

test('guardrails de configuration et aucun accès Firestore direct', async () => {
  const { env } = fixture;
  assert.throws(() => loadConfig({ ...env, MCP_FIREBASE_PROJECT: 'nocturnz-todo' }), /dédié/);
  assert.throws(() => loadConfig({ ...env, FIRESTORE_EMULATOR_HOST: undefined }), /émulateurs/);
  assert.throws(() => loadConfig({ ...env, MCP_PUBLIC_ORIGIN: 'http://example.test' }), /HTTPS/);
  const { FIRESTORE_EMULATOR_HOST } = env;
  const response = await fetch(`http://${FIRESTORE_EMULATOR_HOST}/v1/projects/demo-nz-todo-mcp/databases/(default)/documents/mcp_sandbox_users`);
  assert.equal(response.status, 403);
});

test('métadonnées OAuth, origine et authentification sur tout le transport', async () => {
  const { config, token, alice, disabled } = fixture;
  const challenge = await request('/mcp', { method: 'POST' });
  assert.equal(challenge.status, 401);
  assert.match(challenge.headers.get('www-authenticate'), /oauth-protected-resource\/mcp/);
  assert.equal((await request('/mcp')).status, 401);
  assert.equal((await request('/mcp', { method: 'DELETE' })).status, 401);
  const metadata = await (await request('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(metadata.resource, config.resource);
  assert.deepEqual(metadata.authorization_servers, [config.issuer]);
  assert.deepEqual(metadata.scopes_supported, [READ, WRITE]);
  const { privateKey } = await generateKeyPair('RS256');
  for (const options of [{ aud: 'https://other.invalid/mcp' }, { iss: 'https://false.invalid/' },
    { exp: '1 minute ago' }, { client: config.panelClientId }, { key: privateKey }, { gty: 'client-credentials' }]) {
    const result = await request('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(alice, options) } });
    assert.equal(result.status, 401);
  }
  for (const user of [{ sub: 'fixture|unknown' }, disabled]) {
    const result = await request('/mcp', { method: 'POST', headers: { Authorization: 'Bearer ' + await token(user) } });
    assert.equal(result.status, 403);
  }
  assert.equal((await request('/mcp', { method: 'POST', headers: { Origin: 'https://unrelated.invalid' } })).status, 403);
  const valid = await token(alice);
  const headers = { Authorization: 'Bearer ' + valid, 'Content-Type': 'application/json' };
  assert.equal((await request('/mcp', { headers })).status, 405);
  assert.equal((await request('/mcp', { method: 'POST', headers, body: '{invalid' })).status, 400);
  assert.equal((await request('/mcp', { method: 'POST', headers, body: JSON.stringify('a'.repeat(13_000)) })).status, 413);
});

test('sept outils MCP, isolement, historique atomique et versions concurrentes', async () => {
  const alice = await client(fixture.alice);
  const bob = await client(fixture.bob);
  const reader = await client(fixture.reader);
  const readGrant = await client(fixture.alice, { scopes: READ });
  const { tools } = await alice.listTools();
  assert.deepEqual(new Set(tools.map(tool => tool.name)), new Set([
    'get_connection_status', 'list_test_items', 'get_test_item', 'create_test_item', 'update_test_item',
    'archive_test_item', 'list_recent_changes',
  ]));
  assert(tools.every(tool => tool.inputSchema.additionalProperties === false && tool.outputSchema));
  assert.deepEqual(tools.find(tool => tool.name === 'archive_test_item')._meta.securitySchemes, [{ type: 'oauth2', scopes: [READ, WRITE] }]);
  assert((await call(alice, 'get_connection_status')).structuredContent.lastMcpCheck);
  assert.deepEqual((await call(bob, 'list_test_items')).structuredContent.items, []);
  assert.deepEqual((await call(reader, 'list_test_items')).structuredContent.items, []);

  const input = { operationId: randomUUID(), title: 'Élément fictif', notes: '<script>Texte à conserver tel quel</script>' };
  const results = await Promise.all([call(alice, 'create_test_item', input), call(alice, 'create_test_item', input)]);
  const [created, replay] = results.map(result => result.structuredContent);
  assert.equal(created.item.id, replay.item.id);
  assert.deepEqual([created.replayed, replay.replayed].sort(), [false, true]);
  const id = created.item.id;
  assert.equal((await call(alice, 'get_test_item', { id })).structuredContent.item.notes, input.notes);
  rejected(await call(reader, 'create_test_item', input), 'insufficient_scope');
  rejected(await call(readGrant, 'create_test_item', input), 'insufficient_scope');
  rejected(await call(alice, 'create_test_item', { ...input, title: 'Autre texte' }), 'operation_conflict');
  rejected(await call(alice, 'create_test_item', { ...input, uid: fixture.bob.uid }), 'invalid|Invalid');
  rejected(await call(alice, 'get_test_item', { id: '../sandbox-other' }), 'invalid|Invalid');
  rejected(await call(bob, 'get_test_item', { id }), 'not_found');
  const update = { id, expectedVersion: 1, title: 'Nouvelle version', operationId: randomUUID() };
  rejected(await call(bob, 'update_test_item', update), 'not_found');
  rejected(await call(bob, 'archive_test_item', { id, expectedVersion: 1, operationId: randomUUID() }), 'not_found');
  const rival = { ...update, operationId: randomUUID(), title: 'Changement concurrent' };
  const updates = await Promise.all([call(alice, 'update_test_item', update), call(alice, 'update_test_item', rival)]);
  const committed = updates.find(result => !result.isError).structuredContent.item;
  assert.equal(committed.version, 2);
  rejected(updates.find(result => result.isError), 'version_conflict');

  const archived = { id, expectedVersion: 2, operationId: randomUUID() };
  assert.equal((await call(alice, 'archive_test_item', archived)).structuredContent.item.archived, true);
  assert.equal((await call(alice, 'archive_test_item', archived)).structuredContent.replayed, true);
  rejected(await call(alice, 'update_test_item', { ...update, operationId: randomUUID(), expectedVersion: 3 }), 'archived');
  const { changes } = (await call(alice, 'list_recent_changes')).structuredContent;
  assert.deepEqual(changes.map(change => change.action), ['archive', 'update', 'create']);
  assert(changes.every(change => change.itemId === id && change.actorUid === fixture.alice.uid && change.origin === 'mcp' && change.at));
  assert.equal(changes[2].before, null);
  assert.equal(changes[2].after.notes, input.notes);
  assert.deepEqual(changes[0].before, changes[1].after);
  assert.equal(changes[0].after.version, 3);
  assert.deepEqual((await call(bob, 'list_recent_changes')).structuredContent.changes, []);
  assert.equal((await call(alice, 'get_test_item', { id })).structuredContent.item.archived, true);
  await call(alice, 'create_test_item', { operationId: randomUUID(), title: 'Deuxième élément fictif' });
  const { nextCursor, items } = (await call(alice, 'list_test_items', { limit: 1 })).structuredContent;
  assert.equal(items.length, 1);
  assert.equal(items[0].id, nextCursor);
  assert.equal((await call(alice, 'list_test_items', { after: nextCursor })).structuredContent.items.length, 1);
});

test('panneau individuel, session OAuth PKCE et contenu échappé', async () => {
  const guest = await request('/_dev/mcp');
  assert.match(await guest.text(), /Se connecter/);
  const login = await request('/_dev/mcp/login');
  const pending = login.headers.get('set-cookie').split(';')[0];
  const authUrl = new URL(login.headers.get('location'));
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  const provider = await fetch(authUrl, { redirect: 'manual' });
  const callback = new URL(provider.headers.get('location'));
  const forged = new URL(callback);
  forged.searchParams.set('state', 'incorrect');
  assert.equal((await fetch(forged, { redirect: 'manual', headers: { Cookie: pending } })).status, 400);

  const done = await fetch(callback, { redirect: 'manual', headers: { Cookie: pending } });
  assert.equal(done.status, 303);
  const sessionHeader = done.headers.getSetCookie().find(value => value.startsWith('nz_mcp_session='));
  assert.match(sessionHeader, /HttpOnly/);
  assert.match(sessionHeader, /SameSite=Lax/);
  const session = sessionHeader.split(';')[0];
  const dashboard = await request('/_dev/mcp', { headers: { Cookie: session } });
  assert.equal(dashboard.headers.get('referrer-policy'), 'strict-origin');
  const html = await dashboard.text();
  assert.match(html, /Dernier contrôle depuis un client MCP/);
  assert.match(html, /&lt;script&gt;Texte à conserver tel quel&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.equal((await fetch(callback, { redirect: 'manual', headers: { Cookie: pending } })).status, 401);

  const bob = await fixture.token(fixture.bob, { client: fixture.config.panelClientId });
  assert.equal((await request('/_dev/mcp', { headers: { Cookie: 'nz_mcp_session=' + bob } })).status, 403);
  const toolToken = await fixture.token(fixture.alice);
  assert.equal((await request('/_dev/mcp', { headers: { Cookie: 'nz_mcp_session=' + toolToken } })).status, 401);
  assert.equal((await request('/_dev/mcp/logout', { method: 'POST', headers: { Cookie: session } })).status, 403);
  assert.equal((await request('/_dev/mcp/logout', { method: 'POST', headers: { Cookie: session, Origin: fixture.config.origin } })).status, 303);
});
