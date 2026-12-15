import { createHash, randomUUID } from 'node:crypto';
import { FieldPath, FieldValue } from 'firebase-admin/firestore';

export class ItemError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function createRepository(db) {
  const space = uid => db.collection('mcp_sandbox_users').doc(uid);

  async function get(uid, id) {
    const doc = await space(uid).collection('items').doc(id).get();
    if (!doc.exists) throw new ItemError('not_found');
    return doc.data();
  }

  async function list(uid, { limit, after }) {
    let query = space(uid).collection('items').orderBy(FieldPath.documentId());
    if (after) query = query.startAfter(after);
    const { docs } = await query.limit(limit + 1).get();
    const items = docs.slice(0, limit).map(doc => doc.data());
    return { items, nextCursor: docs.length > limit ? items.at(-1).id : null };
  }

  async function recent(uid, limit) {
    const { docs } = await space(uid).collection('changes').orderBy('at', 'desc').limit(limit).get();
    return docs.map(doc => {
      const { at, action, actorUid, origin, itemId, before, after } = doc.data();
      return { id: doc.id, at: at.toDate().toISOString(), action, actorUid, origin, itemId, before, after };
    });
  }

  async function mutate(uid, action, input) {
    const { operationId, id, expectedVersion, title, notes } = input;
    const owner = space(uid);
    const target = owner.collection('items').doc(action === 'create' ? randomUUID() : id);
    const change = owner.collection('changes').doc(operationId);
    const fingerprint = createHash('sha256').update(JSON.stringify([action, id, expectedVersion, title, notes])).digest('hex');
    return db.runTransaction(async tx => {
      const receipt = await tx.get(change);
      if (receipt.exists) {
        if (receipt.get('fingerprint') !== fingerprint) throw new ItemError('operation_conflict');
        return { item: receipt.get('after'), replayed: true };
      }
      const previous = await tx.get(target);
      const before = previous.exists ? previous.data() : null;
      if (action !== 'create' && !before) throw new ItemError('not_found');
      if (before && before.version !== expectedVersion) throw new ItemError('version_conflict');
      if (before?.archived) throw new ItemError('archived');
      const now = new Date().toISOString();
      const after = before ? {
        ...before, ...(title !== undefined ? { title } : {}), ...(notes !== undefined ? { notes } : {}),
        archived: action === 'archive', updatedAt: now, version: before.version + 1,
      } : { id: target.id, title, notes: notes ?? '', archived: false, createdAt: now, updatedAt: now, version: 1 };
      if (before) tx.set(target, after);
      else tx.create(target, after);
      tx.create(change, {
        fingerprint, itemId: target.id, at: FieldValue.serverTimestamp(), actorUid: uid,
        origin: 'mcp', action, before, after,
      });
      return { item: after, replayed: false };
    });
  }

  async function connection(uid, { check = false } = {}) {
    const ref = space(uid).collection('state').doc('connection');
    if (check) await ref.set({ checkedAt: FieldValue.serverTimestamp() });
    const data = (await ref.get()).data();
    return { authenticated: true, sandbox: true, lastMcpCheck: data?.checkedAt.toDate().toISOString() ?? null };
  }

  return { get, list, recent, mutate, connection };
}
