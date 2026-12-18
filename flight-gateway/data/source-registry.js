// Keeps the list of loaded data sources and which screen is using each one.
export class SourceRegistry {
  constructor() {
    this.items = new Map();
    this.activated = new Map();
    this.previewId = null;
    this.activeId = null;
  }
  register(d) {
    if (!d?.dataset_id) throw Error('DATASET_ID_REQUIRED');
    this.items.set(d.dataset_id, d);
    this.previewId = d.dataset_id;
    return d;
  }
  clearPreview() {
    this.previewId = null;
  }
  preview(id) {
    if (!this.items.has(id)) throw Error('DATASET_NOT_REGISTERED');
    this.previewId = id;
    return this.selected();
  }
  activate(id) {
    if (!this.items.has(id)) throw Error('DATASET_NOT_REGISTERED');
    this.activeId = id;
    this.activated.set(id, { ...this.items.get(id) });
    return this.active();
  }
  get(id) {
    return this.activated.get(id) ?? this.items.get(id) ?? null;
  }
  selected() {
    return this.items.get(this.previewId) ?? null;
  }
  active() {
    return this.get(this.activeId);
  }
  list() {
    return [...this.items.values()];
  }
}
