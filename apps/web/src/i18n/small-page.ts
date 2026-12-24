/**
 * As much of a browser's document as React asks for, so that a test can open the app and use it. It
 * keeps the tree, the attributes and the listeners; it lays nothing out.
 */
class SmallNode {
  parentNode: SmallNode | null = null;
  childNodes: SmallNode[] = [];
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();
  constructor(
    readonly nodeType: number,
    readonly nodeName: string,
    public data = '',
  ) {}

  get ownerDocument(): unknown {
    return globalThis.document;
  }
  get firstChild(): SmallNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): SmallNode | null {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling(): SmallNode | null {
    const around = this.parentNode?.childNodes ?? [];
    return around[around.indexOf(this) + 1] ?? null;
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(text: string) {
    this.data = text;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.data : this.childNodes.map((child) => child.textContent).join('');
  }
  set textContent(text: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (text !== '') this.appendChild(new SmallNode(3, '#text', text));
  }
  appendChild(child: SmallNode): SmallNode {
    return this.insertBefore(child, null);
  }
  append(child: SmallNode): void {
    this.appendChild(child);
  }
  remove(): void {
    this.parentNode?.removeChild(this);
  }
  insertBefore(child: SmallNode, before: SmallNode | null): SmallNode {
    child.parentNode?.removeChild(child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: SmallNode): SmallNode {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  contains(other: SmallNode | null): boolean {
    return other !== null && (other === this || this.contains(other.parentNode));
  }
  addEventListener(type: string, listener: (event: unknown) => void, how?: boolean | { capture?: boolean }): void {
    // React listens to everything twice, on the way down as well. Up is enough here.
    if (how === true || (typeof how === 'object' && how.capture)) return;
    this.listeners.set(type, (this.listeners.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }
  /** What a browser does when the reader clicks or picks something. */
  happens(type: string): void {
    const event = { type, target: this, bubbles: true, timeStamp: 0, preventDefault: () => {}, stopPropagation: () => {} };
    for (let node: SmallNode | null = this; node; node = node.parentNode) for (const listener of node.listeners.get(type) ?? []) listener(event);
  }
}

/** Takes every stroke of a canvas and paints nothing. */
const NO_PAINT: unknown = new Proxy(function () {}, { get: () => NO_PAINT, apply: () => NO_PAINT, construct: () => NO_PAINT as object, set: () => true });

export class SmallElement extends SmallNode {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly style = { setProperty: (): void => {} };
  readonly dataset: Record<string, string> = {};
  readonly clientWidth = 0;
  name = '';
  type = '';
  value = '';
  checked = false;
  constructor(name: string, readonly namespaceURI: string) {
    super(1, name.toUpperCase());
    this.tagName = this.nodeName;
  }
  get children(): SmallElement[] {
    return this.childNodes.filter((child) => child instanceof SmallElement);
  }
  get options(): SmallElement[] {
    return this.all('option');
  }
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  focus(): void {}
  click(): void {
    this.happens('click');
  }
  getContext(): unknown {
    return NO_PAINT;
  }
  /** The one thing React looks for: the other choices of a group. */
  querySelectorAll(selector: string): SmallElement[] {
    const name = /^input\[name="(.*?)"\]\[type="radio"\]$/.exec(selector)?.[1];
    if (name === undefined) throw new Error(`The small page cannot look for ${selector}`);
    return this.all('input').filter((input) => input.name === name);
  }
  /** Every element of this kind inside, in the order of the page. */
  all(name: string): SmallElement[] {
    return this.childNodes.flatMap((child) => (child instanceof SmallElement ? [...(child.tagName === name.toUpperCase() ? [child] : []), ...child.all(name)] : []));
  }
}

const HTML = 'http://www.w3.org/1999/xhtml';

const heard = new SmallNode(0, '');
/** Follows a link to another page of the app. */
export function goTo(hash: string): void {
  location.hash = hash;
  heard.happens('hashchange');
}

/** Opens an empty page at this address and says where the app belongs in it. `window` is the global object, as in a browser. */
export function openSmallPage(hash: string): SmallElement {
  const watcher = class {
    observe(): void {}
    disconnect(): void {}
  };
  const root = new SmallElement('div', HTML);
  const whole = new SmallNode(9, '#document');
  Object.assign(whole, {
    documentElement: new SmallElement('html', HTML),
    body: root,
    activeElement: null,
    title: '',
    createElement: (name: string) => new SmallElement(name, HTML),
    createElementNS: (space: string, name: string) => new SmallElement(name, space),
    createTextNode: (text: string) => new SmallNode(3, '#text', text),
    querySelectorAll: root.querySelectorAll.bind(root),
    defaultView: globalThis,
  });
  root.parentNode = whole;
  const stored = new Map<string, string>();
  const globals = {
    document: whole,
    window: globalThis,
    location: { hash, href: `https://hush.test/${hash}`, hostname: 'hush.test', origin: 'https://hush.test', protocol: 'https:' },
    localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) },
    addEventListener: heard.addEventListener.bind(heard),
    removeEventListener: heard.removeEventListener.bind(heard),
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    scrollTo: () => {},
    requestAnimationFrame: (paint: (at: number) => void) => setImmediate(() => paint(performance.now())),
    cancelAnimationFrame: clearImmediate,
    getComputedStyle: () => ({ backgroundColor: '', getPropertyValue: () => '' }),
    scrollY: 0,
    IntersectionObserver: watcher,
    ResizeObserver: watcher,
    devicePixelRatio: 1,
    Path2D: NO_PAINT,
    HTMLIFrameElement: class {},
  };
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  return root;
}
