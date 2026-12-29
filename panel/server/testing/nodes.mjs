// Just enough of a page to try what a piece of web/js draws, without a browser: a tree of plain nodes.
export class Node {
  constructor(tag, cls = "", text) {
    Object.assign(this, { tag, className: cls || "", kids: [], attrs: {}, dataset: {}, style: { setProperty() {} } }); if (text != null) this.append(text);
    this.classList = { toggle() {}, contains: (c) => this.className.split(" ").includes(c) };
  }
  append(...x) { for (const k of x) { if (k instanceof Node) { k.remove(); k.parent = this; } this.kids.push(k); } }
  prepend(x) { if (x instanceof Node) x.parent = this; this.kids.unshift(x); }
  replaceChildren(...x) { for (const k of [...this.kids]) k.remove?.(); this.kids = []; this.append(...x); }
  insertBefore(x, at) { x.remove(); x.parent = this; this.kids.splice(at ? this.kids.indexOf(at) : this.kids.length, 0, x); }
  remove() { if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; }
  setAttribute(k, v) { this.attrs[k] = v; } getAttribute(k) { return this.attrs[k] ?? null; }
  get children() { return this.kids.filter((k) => k instanceof Node); } get childNodes() { return this.kids; } get firstChild() { return this.kids[0] || null; } get lastChild() { return this.kids.at(-1) || null; }
  get textContent() { return this.kids.map((k) => k.textContent ?? k).join(""); }
  get isConnected() { return this.id === "cmLanding" || !!this.parent?.isConnected; }
  all() { return this.children.flatMap((k) => [k, ...k.all()]); }
  // "#id", ".class" or [data-k="…"], alone or as the end of a path.
  querySelector(sel) {
    const s = sel.split(" ").at(-1), k = s.match(/^\[data-k="(.*)"\]$/)?.[1];
    return this.all().find((n) => (k !== undefined ? n.dataset.k === k : s[0] === "#" ? n.id === s.slice(1) : s[0] === "." && n.classList.contains(s.slice(1)))) || null;
  }
  closest(sel) { return this.classList.contains(sel.slice(1)) ? this : this.parent?.closest(sel) || null; }
  contains(n) { return !!n && (n === this || this.all().includes(n)); }
  matches() { return false; } addEventListener() {}
}
