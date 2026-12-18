// ARINC 429 evidence file store for the local server (Node only).
import { mkdir, open, readFile } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
/** Payloads stay on disk; in-memory index holds IDs, offsets and filter fields only. fsync per complete line.
 * Partial/corrupt bytes are preserved and warnings exposed. No silent rewrite/repair. */
export class EvidenceStore {
  static async open(dir) {
    const s = new EvidenceStore(dir);
    await mkdir(dir, { recursive: true });
    for (const name of ['receiver', 'evaluation', 'configuration']) await s.scan(name);
    return s;
  }
  constructor(dir) {
    this.dir = dir;
    this.maps = { receiver: new Map(), evaluation: new Map(), configuration: new Map() };
    this.tails = {};
    this.offsets = {};
    this.warnings = [];
    this.archivedThrough = 0;
    this.queue = Promise.resolve();
  }
  async scan(name) {
    const path = join(this.dir, name + '.jsonl');
    let size = 0;
    try {
      const f = await open(path, 'a+');
      const st = await f.stat();
      size = st.size;
      if (size) {
        const b = Buffer.alloc(1);
        await f.read(b, 0, 1, size - 1);
        this.tails[name] = b[0] !== 10;
      }
      await f.close();
    } catch (e) {
      throw Error('STORE_OPEN_FAILED: ' + e.code);
    }
    let offset = 0,
      lineNo = 0;
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const line of lines) {
      lineNo++;
      const length = Buffer.byteLength(line) + 1;
      try {
        if (offset + length > size) throw Error('TRUNCATED_LAST_LINE');
        const { data, sha } = JSON.parse(line);
        if (hash(data) !== sha) throw Error('CHECKSUM_MISMATCH');
        if (!data.event_id) throw Error('ID_MISSING');
        if (this.maps[name].has(data.event_id)) throw Error('DUPLICATE_ID');
        const item = {
          offset,
          length,
          sha,
          equipment: data.equipment ?? '',
          outcome: data.outcome ?? '',
          verdict: data.receiver?.verdict ?? '',
          session_id: data.session_id ?? ''
        };
        this.maps[name].set(data.event_id, item);
        if (name === 'configuration' && data.action === 'ARCHIVE')
          this.archivedThrough = Math.max(this.archivedThrough, data.through);
      } catch (e) {
        this.warnings.push({ file: name, line: lineNo, reason: e.message });
      }
      offset += length;
    }
    this.offsets[name] = size;
  }
  async read(name, id) {
    const meta = this.maps[name].get(id);
    if (!meta) return null;
    const f = await open(join(this.dir, name + '.jsonl'), 'r');
    try {
      const b = Buffer.alloc(meta.length);
      await f.read(b, 0, b.length, meta.offset);
      return JSON.parse(b.toString('utf8')).data;
    } finally {
      await f.close();
    }
  }
  async line(name, data) {
    if (this.poisoned) throw Error('STORE_RECOVERY_REQUIRED');
    const existing = this.maps[name].get(data.event_id),
      sha = hash(data);
    if (existing) {
      if (existing.sha !== sha) throw Error('ID_CONFLICT');
      return true;
    }
    const line = JSON.stringify({ sha, data }) + '\n',
      prefix = this.tails[name] ? '\n' : '',
      bytes = Buffer.from(prefix + line);
    const f = await open(join(this.dir, name + '.jsonl'), 'a');
    try {
      await f.writeFile(bytes);
      await f.sync();
    } catch (e) {
      this.poisoned = true;
      this.warnings.push({ file: name, reason: 'WRITE_FAILED:' + e.code });
      throw e;
    } finally {
      await f.close();
    }
    const offset = this.offsets[name] + Buffer.byteLength(prefix);
    this.offsets[name] += bytes.length;
    this.tails[name] = false;
    this.maps[name].set(data.event_id, {
      offset,
      length: Buffer.byteLength(line),
      sha,
      equipment: data.equipment ?? '',
      outcome: data.outcome ?? '',
      verdict: data.receiver?.verdict ?? '',
      session_id: data.session_id ?? ''
    });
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
        policy: '원본 JSONL 보존 · includeArchived로 조회/내보내기'
      };
    });
  }
  *ids(q = {}) {
    let n = 0;
    for (const [id, m] of this.maps.receiver) {
      n++;
      if (!q.includeArchived && n <= this.archivedThrough) continue;
      if (q.equipment && q.equipment !== m.equipment) continue;
      if (q.session_id && q.session_id !== m.session_id) continue;
      if (q.verdict && q.verdict !== m.verdict) continue;
      if (q.outcome && this.maps.evaluation.get(id)?.outcome !== q.outcome) continue;
      yield id;
    }
  }
  async page(q = {}) {
    const offset = Math.max(0, Number(q.offset) || 0),
      limit = Math.max(1, Math.min(100, Number(q.limit) || 25));
    let total = 0;
    const events = [];
    for (const id of this.ids(q)) {
      if (total >= offset && events.length < limit)
        events.push({
          ...(await this.read('receiver', id)),
          evaluation: await this.read('evaluation', id)
        });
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
    for (const id of this.ids(q))
      yield { ...(await this.read('receiver', id)), evaluation: await this.read('evaluation', id) };
  }
}
