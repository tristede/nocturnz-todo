import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { makeFixture } from './fixture.js';

const fixture = await makeFixture({ port: 8091 });
const { alice, config } = fixture;
const client = new Client({ name: 'nz-mcp-local-preview', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(config.resource), {
  requestInit: { headers: { Authorization: 'Bearer ' + await fixture.token(alice) } },
}));
async function call(name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error('Démonstration MCP : ' + result.content[0]?.text);
  return result.structuredContent;
}
await call('get_connection_status');
if (!(await call('list_test_items', { limit: 1 })).items.length) {
  const { item } = await call('create_test_item', {
    operationId: randomUUID(), title: 'Projet fictif', notes: 'Exemple pour le bac à sable.',
  });
  await call('update_test_item', {
    id: item.id, expectedVersion: item.version, operationId: randomUUID(), title: 'Projet fictif révisé',
  });
}
await client.close();
console.log('Panneau local : ' + config.origin + '/_dev/mcp');
console.log('OAuth et données fictives dans les émulateurs. Ce serveur ne doit pas être exposé.');
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
  await fixture.close();
  process.exit(0);
});
