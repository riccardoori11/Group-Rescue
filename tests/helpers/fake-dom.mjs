// Minimal DOM, just enough for src/ui. It models the behaviors the UI relies
// on: text-only content (textContent never parses markup), focus loss when a
// focused node is detached, and change events on file inputs.
class FakeNode {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase(); this.ownerDocument = doc; this.children = []; this.parentNode = null;
    this.attributes = {}; this.dataset = {}; this.listeners = {}; this.hidden = false; this.disabled = false;
    this.id = ''; this.className = ''; this.tabIndex = -1; this.value = ''; this._text = '';
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._detachAll(); this._text = String(value); }
  _detachAll() { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1);
      node.parentNode = this; this.children.push(node);
    }
  }
  replaceChildren(...nodes) { this._detachAll(); this.append(...nodes); }
  contains(node) { for (let n = node; n; n = n.parentNode) if (n === this) return true; return false; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); }
  dispatchEvent(event) {
    if (this.disabled && event.type === 'click') return;
    for (const handler of this.listeners[event.type] ?? []) handler(event);
  }
  click() { this.dispatchEvent({ type: 'click' }); }
  focus() { if (this.ownerDocument.body.contains(this)) this.ownerDocument._focused = this; }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  find(predicate) { return this.descendants().filter(predicate); }
}

export function createFakeDocument() {
  const doc = { _focused: null };
  doc.body = new FakeNode('body', doc);
  doc.createElement = tag => new FakeNode(tag, doc);
  doc.getElementById = id => doc.body.descendants().find(node => node.id === id) ?? null;
  Object.defineProperty(doc, 'activeElement', {
    get() { return doc._focused && doc.body.contains(doc._focused) ? doc._focused : doc.body; },
  });
  const root = doc.createElement('div');
  root.id = 'app';
  doc.body.append(root);
  globalThis.HTMLElement = FakeNode;
  return { doc, root };
}

/** Mimics the browser: the change event fires only when the input has a new selection. */
export function pickFile(input, file) {
  input.files = [file];
  input.dispatchEvent({ type: 'change' });
}
export const byTestId = (root, id) => root.find(node => node.dataset.testid === id);
