import { createRemoteJWKSet, jwtVerify } from 'jose';
import { READ, SCOPES } from './config.js';

export class AccessError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export function createAuthenticator(config, firebaseAuth) {
  const keys = createRemoteJWKSet(new URL('/.well-known/jwks.json', config.issuer));
  return async function authenticate(token, channel) {
    if (!token || token.length > 7500) throw new AccessError(401, 'invalid_token');
    let claims;
    try {
      ({ payload: claims } = await jwtVerify(token, keys, {
        issuer: config.issuer, audience: config.resource, algorithms: ['RS256'],
        requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp'],
        maxTokenAge: '1 hour', clockTolerance: '5 seconds',
      }));
    } catch (error) {
      if (error.code === 'ERR_JWKS_TIMEOUT' || !error.code) throw error;
      throw new AccessError(401, 'invalid_token');
    }
    const panel = channel === 'panel';
    const expectedClient = panel ? config.panelClientId : config.clientId;
    if (claims.azp !== expectedClient || (claims.client_id && claims.client_id !== expectedClient) ||
        (claims.gty && claims.gty !== 'authorization_code' && claims.gty !== 'refresh_token')) {
      throw new AccessError(401, 'invalid_token');
    }
    const grant = config.users.get(claims.sub);
    if (!grant || (panel && grant.uid !== config.panelUid)) throw new AccessError(403, 'access_denied');
    const requested = typeof claims.scope === 'string' ? claims.scope.split(' ') : [];
    const scopes = SCOPES.filter(scope => grant.scopes.includes(scope) && requested.includes(scope) && (!panel || scope === READ));
    if (!scopes.includes(READ)) throw new AccessError(403, 'insufficient_scope');
    try {
      const account = await firebaseAuth.getUser(grant.uid);
      if (account.disabled) throw new AccessError(403, 'access_denied');
    } catch (error) {
      if (error.code === 'auth/user-not-found') throw new AccessError(403, 'access_denied');
      throw error;
    }
    return { uid: grant.uid, scopes, expiresAt: claims.exp };
  };
}
