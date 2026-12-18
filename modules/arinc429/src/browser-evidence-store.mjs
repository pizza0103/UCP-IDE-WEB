// Browser twin of evidence-store.mjs: same append-only rules (checksummed lines, duplicate id = no-op,
// changed payload under an existing id = ID_CONFLICT, archive hides but never deletes), kept in IndexedDB.
const sha = async x =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(x)))
    )
  ]
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
const req = r =>
  new Promise((ok, fail) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });

export class BrowserEvidenceStore {
  static async open(name = 'ucp-arinc429-evidence', idb = globalThis.indexedDB) {
    if (!idb) throw Error('STORE_OPEN_FAILED: IndexedDB unavailable');
    const open = idb.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('lines', { autoIncrement: true });
    const db = await req(open).catch(e => {
      throw Error('STORE_OPEN_FAILED: ' + (e?.name ?? e));
    });
    const s = new BrowserEvidenceStore(db);
    for (const line of await req(db.transaction('lines').objectStore('lines').getAll()))
      await s.index(line);
    return s;
  }
  constructor(db) {
    this.db = db;
    this.maps = { receiver: new Map(), evaluation: new Map(), configuration: new Map() };
    this.warnings = [];
    this.archivedThrough = 0;
    this.queue = Promise.resolve();
  }
  async index({ file, sha: recorded, data }, persisted = true) {
    try {
      if ((await sha(data)) !== recorded) throw Error('CHECKSUM_MISMATCH');
      if (!data?.event_id) throw Error('ID_MISSING');
      if (this.maps[file].has(data.event_id)) throw Error('DUPLICATE_ID');
      this.maps[file].set(data.event_id, { sha: recorded, data });
      if (file === 'configuration' && data.action === 'ARCHIVE')
        this.archivedThrough = Math.max(this.archivedThrough, data.through);
    } catch (e) {
      if (persisted) this.warnings.push({ file, reason: e.message });
      else throw e;
    }
  }
  async line(file, data) {
    const existing = this.maps[file].get(data.event_id),
      h = await sha(data);
    if (existing) {
      if (existing.sha !== h) throw Error('ID_CONFLICT');
      return true;
    }
    const record = { file, sha: h, data };
    const tx = this.db.transaction('lines', 'readwrite');
    tx.objectStore('lines').add(record);
    await new Promise((ok, fail) => {
      tx.oncomplete = ok;
      tx.onerror = tx.onabort = () => fail(Error('WRITE_FAILED:' + (tx.error?.name ?? 'abort')));
    });
    await this.index(record, false);
    return false;
  }
  locked(fn) {
    const p = this.queue.then(fn);
    this.queue = p.catch(() => {});
    return p;
  }
  append(evidence, evaluation) {
    return this.locked(async () => {
      const duplicate = await this.line('receiver', evidence);
      if (evaluation)
        await this.line('evaluation', {
          ...evaluation,
          event_id: evidence.event_id,
          session_id: evidence.session_id
        });
      return { event_id: evidence.event_id, duplicate };
    });
  }
  configure(data) {
    return this.locked(() => this.line('configuration', data));
  }
  archive(confirmation) {
    if (confirmation !== 'confirmed') throw Error('CONFIRM_REQUIRED');
    return this.locked(async () => {
      const through = this.maps.receiver.size;
      await this.line('configuration', {
        event_id: 'archive:' + crypto.randomUUID(),
        action: 'ARCHIVE',
        timestamp: new Date().toISOString(),
        through
      });
      this.archivedThrough = through;
      return {
        archivedThrough: through,
        policy: '원본 기록 보존 · includeArchived로 조회/내보내기'
      };
    });
  }
  *ids(q = {}) {
    let n = 0;
    for (const [id, { data }] of this.maps.receiver) {
      n++;
      if (!q.includeArchived && n <= this.archivedThrough) continue;
      if (q.equipment && q.equipment !== (data.equipment ?? '')) continue;
      if (q.session_id && q.session_id !== (data.session_id ?? '')) continue;
      if (q.verdict && q.verdict !== (data.receiver?.verdict ?? '')) continue;
      if (q.outcome && this.maps.evaluation.get(id)?.data.outcome !== q.outcome) continue;
      yield id;
    }
  }
  full(id) {
    return {
      ...this.maps.receiver.get(id).data,
      evaluation: this.maps.evaluation.get(id)?.data ?? null
    };
  }
  async page(q = {}) {
    const offset = Math.max(0, Number(q.offset) || 0),
      limit = Math.max(1, Math.min(100, Number(q.limit) || 25));
    let total = 0;
    const events = [];
    for (const id of this.ids(q)) {
      if (total >= offset && events.length < limit) events.push(this.full(id));
      total++;
    }
    return {
      events,
      total,
      offset,
      limit,
      next: offset + events.length,
      warnings: this.warnings,
      archivedThrough: this.archivedThrough
    };
  }
  async *export(q = {}) {
    for (const id of this.ids(q)) yield this.full(id);
  }
}
