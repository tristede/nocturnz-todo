import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { AccessError } from './auth.js';
import { READ } from './config.js';

const escape = text => String(text).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const date = value => new Intl.DateTimeFormat('fr-BE', { dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Brussels' }).format(new Date(value));
const actionLabels = { create: 'Création', update: 'Modification', archive: 'Archivage' };
const stylesheet = fileURLToPath(new URL('./panel/style.css', import.meta.url));

function page(body) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nocturnz / MCP</title><link rel="stylesheet" href="/_dev/mcp/style.css"></head>
  <body><main><header>Nocturnz <span>/</span> todo</header><h1>Bac à sable MCP</h1>${body}</main></body></html>`;
}

function itemContent(item) {
  if (!item) return '<span class="muted">—</span>';
  return `<strong>${escape(item.title)}</strong><small>Version ${item.version}${item.archived ? ' · Archivé' : ''}</small>${item.notes ? '<p class="notes">' + escape(item.notes) + '</p>' : ''}`;
}

function dashboard(items, changes, status) {
  return page(`<section class="card">
    <h2>Connexion</h2><p>Compte autorisé · Firestore accessible</p>
    <p class="muted">${status.lastMcpCheck ? 'Dernier contrôle depuis un client MCP · ' + date(status.lastMcpCheck) : 'Aucun contrôle reçu depuis un client MCP'}</p>
    <div class="actions"><a class="button" href="/_dev/mcp">Actualiser</a><form method="post" action="/_dev/mcp/logout"><button>Se déconnecter</button></form></div>
  </section>
  <section class="card" id="elements"><h2>Éléments de test</h2>
    ${items.items.length ? '<ul>' + items.items.map(item => '<li>' + itemContent(item) + '</li>').join('') + '</ul>' : '<p class="muted">Aucun élément.</p>'}
    ${items.nextCursor ? '<a href="/_dev/mcp?after=' + encodeURIComponent(items.nextCursor) + '#elements">Page suivante</a>' : ''}
  </section>
  <section class="card"><h2>Modifications récentes</h2>
    ${changes.length ? '<ol>' + changes.map(change => `<li><strong>${actionLabels[change.action]} · ${date(change.at)}</strong>
      <small>${escape(change.itemId)} · ${escape(change.actorUid)} · MCP</small>
      <div class="comparison"><div><small>Avant</small>${itemContent(change.before)}</div><div><small>Après</small>${itemContent(change.after)}</div></div></li>`).join('') + '</ol>' : '<p class="muted">Aucune modification.</p>'}
  </section>`);
}

export function registerPanel(app, config, authenticate, repository) {
  const panel = '/_dev/mcp';
  const callback = config.origin + panel + '/callback';
  const prefix = config.local ? '' : '__Host-';
  const cookie = name => prefix + 'nz_mcp_' + name;
  const options = { httpOnly: true, secure: !config.local, sameSite: 'lax', path: '/' };
  function readCookie(req, name) {
    const key = cookie(name) + '=';
    return req.get('cookie')?.split(/;\s*/).find(value => value.startsWith(key))?.slice(key.length);
  }

  app.get(panel + '/style.css', (_req, res) => res.sendFile(stylesheet));

  app.get(panel + '/login', (_req, res) => {
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    res.cookie(cookie('login'), state + '.' + verifier, { ...options, maxAge: 600_000 });
    const target = new URL('/authorize', config.issuer);
    target.search = new URLSearchParams({
      response_type: 'code', client_id: config.panelClientId, redirect_uri: callback, state,
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      audience: config.resource, scope: READ,
    });
    res.redirect(303, target.href);
  });

  app.get(panel + '/callback', async (req, res) => {
    const [state, verifier] = (readCookie(req, 'login') || '').split('.');
    res.clearCookie(cookie('login'), options);
    if (!verifier || !state || req.query.state !== state || typeof req.query.code !== 'string') {
      return res.status(400).send(page('<p>Connexion expirée ou refusée.</p><a href="/_dev/mcp">Retour</a>'));
    }
    const tokenResponse = await fetch(new URL('/oauth/token', config.issuer), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', client_id: config.panelClientId, client_secret: config.panelSecret,
        code: req.query.code, redirect_uri: callback, code_verifier: verifier,
      }),
    });
    if (!tokenResponse.ok) return res.status(401).send(page('<p>Connexion refusée.</p><a href="/_dev/mcp">Retour</a>'));
    const token = (await tokenResponse.json()).access_token;
    if (typeof token !== 'string' || token.length > 3600) return res.status(401).send(page('<p>Session indisponible.</p>'));
    const actor = await authenticate(token, 'panel');
    const maxAge = Math.min(3600, actor.expiresAt - Math.floor(Date.now() / 1000)) * 1000;
    if (maxAge <= 0) return res.status(401).send(page('<p>Session expirée.</p>'));
    return res.cookie(cookie('session'), token, { ...options, maxAge }).redirect(303, panel);
  });

  app.post(panel + '/logout', (req, res) => {
    if (req.get('origin') !== config.origin) return res.sendStatus(403);
    return res.clearCookie(cookie('session'), options).redirect(303, panel);
  });

  app.get(panel, async (req, res) => {
    const token = readCookie(req, 'session');
    if (!token) return res.send(page('<section class="card"><a class="button" href="/_dev/mcp/login">Se connecter</a></section>'));
    let actor;
    try {
      actor = await authenticate(token, 'panel');
    } catch (error) {
      if (!(error instanceof AccessError)) throw error;
      return res.clearCookie(cookie('session'), options).status(error.status).send(page(
        '<section class="card"><p>Session expirée ou accès refusé.</p><a class="button" href="/_dev/mcp/login">Se connecter</a></section>',
      ));
    }
    const after = z.uuid().optional().safeParse(req.query.after);
    if (!after.success) return res.sendStatus(400);
    const [items, changes, status] = await Promise.all([
      repository.list(actor.uid, { limit: 20, after: after.data }),
      repository.recent(actor.uid, 20),
      repository.connection(actor.uid),
    ]);
    return res.set('Referrer-Policy', 'strict-origin').send(dashboard(items, changes, status));
  });
}
