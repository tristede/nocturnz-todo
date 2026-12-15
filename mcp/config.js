import { z } from 'zod';

export const READ = 'sandbox:read';
export const WRITE = 'sandbox:write';
export const SCOPES = [READ, WRITE];

const uid = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const https = (value, { local = false } = {}) => {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(local && url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('URL HTTPS requise (HTTP loopback réservé aux émulateurs)');
  }
  return url;
};

export function loadConfig(env) {
  const projectId = env.MCP_FIREBASE_PROJECT;
  const local = projectId === 'demo-nz-todo-mcp';
  if (!local && !/^nz-todo-mcp-[a-z0-9-]+$/.test(projectId || '')) throw new Error('Projet Firebase MCP dédié requis');
  const emulators = [env.FIRESTORE_EMULATOR_HOST, env.FIREBASE_AUTH_EMULATOR_HOST];
  if (local ? !emulators.every(host => /^127\.0\.0\.1:\d+$/.test(host || '')) : emulators.some(Boolean)) {
    throw new Error('Les deux émulateurs loopback sont requis en mode local uniquement');
  }
  const base = https(env.MCP_PUBLIC_ORIGIN, { local });
  if (base.pathname !== '/') throw new Error('MCP_PUBLIC_ORIGIN doit être une origine');
  const issuer = https(env.MCP_OAUTH_ISSUER, { local });
  if (issuer.pathname !== '/') throw new Error('L’issuer Auth0 doit être à la racine');
  const users = z.array(z.strictObject({
    sub: z.string().min(1).max(255),
    uid,
    scopes: z.array(z.enum(SCOPES)).nonempty(),
  })).nonempty().parse(JSON.parse(env.MCP_IDENTITIES_JSON || '[]'));
  if (new Set(users.map(user => user.sub)).size !== users.length ||
      new Set(users.map(user => user.uid)).size !== users.length) throw new Error('Identités OAuth et UID doivent être uniques');
  const clientId = z.string().min(1).parse(env.MCP_OAUTH_CLIENT_ID);
  const panelClientId = z.string().min(1).parse(env.MCP_PANEL_CLIENT_ID);
  const panelUid = uid.parse(env.MCP_PANEL_UID);
  if (clientId === panelClientId || !users.some(user => user.uid === panelUid && user.scopes.includes(READ))) {
    throw new Error('Client OAuth du panneau distinct et UID autorisé en lecture requis');
  }
  return {
    projectId, local, origin: base.origin, issuer: issuer.href,
    resource: new URL('/mcp', base).href,
    clientId, panelClientId, panelUid,
    panelSecret: z.string().min(1).parse(env.MCP_PANEL_CLIENT_SECRET),
    users: new Map(users.map(user => [user.sub, user])),
  };
}
