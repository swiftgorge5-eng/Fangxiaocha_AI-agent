export const PHOTO_LIMIT = 6;

export class PhotoSelection {
  // 真实照片按选择顺序入列。确认状态不写进照片或请求。
  #entries = [];
  #samples = [];

  get full() {
    return this.#entries.length >= PHOTO_LIMIT;
  }

  get photos() {
    if (!this.#entries.length) return this.#samples;
    return this.#entries.filter(entry => !entry.pending).map(entry => entry.photo);
  }

  get pendingPhotos() {
    return this.#entries.filter(entry => entry.pending).map(entry => entry.photo);
  }

  useSamples(samples) {
    this.#entries = [];
    this.#samples = samples;
  }

  add(photo, pending) {
    if (this.full) return false;
    // 只有待确认照片时暂存示例，取消后恢复。首张真实照片获准后替换示例。
    if (!pending) this.#samples = [];
    this.#entries.push({ photo, pending });
    return true;
  }

  confirm() {
    if (!this.#entries.length) return;
    this.#samples = [];
    for (const entry of this.#entries) entry.pending = false;
  }

  discard() {
    this.#entries = this.#entries.filter(entry => !entry.pending);
  }

  remove(id) {
    this.#entries = this.#entries.filter(entry => entry.photo.id !== id);
    this.#samples = this.#samples.filter(photo => photo.id !== id);
  }
}
