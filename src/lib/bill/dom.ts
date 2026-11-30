/**
 * A tiny DOM query helper for the provider HTML parser.
 *
 * The provider's markup is ASP.NET WebForms: simple class names, no custom
 * elements. A few jQuery-shaped helpers keep the parser readable without
 * shipping cheerio (which needs Node shims) to the phone.
 */

export class Q {
  readonly els: Element[];

  constructor(value: Element[] | Element | NodeListOf<Element> | null | undefined) {
    if (!value) this.els = [];
    else if (value instanceof Element) this.els = [value];
    else this.els = Array.from(value as ArrayLike<Element>);
  }

  get length(): number {
    return this.els.length;
  }

  first(): Q {
    return new Q(this.els.slice(0, 1));
  }

  eq(index: number): Q {
    return new Q(index < 0 ? this.els.slice(index) : this.els.slice(index, index + 1));
  }

  get(index: number): Element | undefined {
    return this.els[index];
  }

  toArray(): Element[] {
    return this.els.slice();
  }

  each(fn: (index: number, element: Element) => void): this {
    this.els.forEach((element, index) => fn(index, element));
    return this;
  }

  find(selector: string): Q {
    return new Q(this.els.flatMap((element) => Array.from(element.querySelectorAll(selector))));
  }

  /** All following siblings matching the selector, across every element in the set. */
  nextAll(selector: string): Q {
    const out: Element[] = [];
    for (const element of this.els) {
      let sibling = element.nextElementSibling;
      while (sibling) {
        if (sibling.matches(selector)) out.push(sibling);
        sibling = sibling.nextElementSibling;
      }
    }
    return new Q(out);
  }

  parent(): Q {
    const seen = new Set<Element>();
    const out: Element[] = [];
    for (const element of this.els) {
      const parent = element.parentElement;
      if (parent && !seen.has(parent)) {
        seen.add(parent);
        out.push(parent);
      }
    }
    return new Q(out);
  }

  text(): string {
    return this.els.map((element) => element.textContent ?? "").join(" ");
  }

  attr(name: string): string | undefined {
    return this.els[0]?.getAttribute(name) ?? undefined;
  }

  setAttr(name: string, value: string): this {
    for (const element of this.els) element.setAttribute(name, value);
    return this;
  }

  removeAttr(name: string): this {
    for (const element of this.els) element.removeAttribute(name);
    return this;
  }

  remove(): this {
    for (const element of this.els) element.remove();
    return this;
  }

  empty(): this {
    for (const element of this.els) element.replaceChildren();
    return this;
  }

  clone(): Q {
    return new Q(this.els.map((element) => element.cloneNode(true) as Element));
  }

  append(child: Q | Element | string): this {
    for (const element of this.els) {
      if (typeof child === "string") element.insertAdjacentHTML("beforeend", child);
      else if (child instanceof Q)
        for (const node of child.els) element.append(node.cloneNode(true));
      else element.append(child);
    }
    return this;
  }

  prepend(child: Q | Element | string): this {
    for (const element of this.els) {
      if (typeof child === "string") element.insertAdjacentHTML("afterbegin", child);
      else if (child instanceof Q) {
        const nodes = child.els.map((node) => node.cloneNode(true));
        element.prepend(...nodes);
      } else element.prepend(child);
    }
    return this;
  }
}

/** Parse a full HTML page. `text/html` never throws or runs scripts. */
export function parseHtml(html: string): Document {
  // PITC's response starts with a UTF-8 BOM and blank lines. A BOM before the
  // doctype makes the HTML parser drop the real <head> into <body>, which would
  // lose every provider stylesheet when we rebuild the printable copy.
  return new DOMParser().parseFromString(html.replace(/^\uFEFF/, "").trimStart(), "text/html");
}

/**
 * `q("#id")` queries a document, `q(selector, element)` queries a subtree.
 * `q("<div></div>")` creates an element, like cheerio's `$('<div>')`.
 */
export function q(selector: string, root: Document | Element = document): Q {
  if (selector.trimStart().startsWith("<")) {
    const template = document.createElement("template");
    template.innerHTML = selector.trim();
    return new Q(template.content.firstElementChild);
  }
  return new Q(root.querySelectorAll(selector));
}

export function fromElement(element: Element | null): Q {
  return new Q(element);
}

/** Serialise a parsed document back to a standalone page. */
export function serializeDocument(doc: Document): string {
  const doctype = doc.doctype ? "<!doctype html>\n" : "";
  return doctype + doc.documentElement.outerHTML;
}

/** Walk up from an element until its class matches. Used by the right-hand date panel. */
export function closestClass(element: Element, pattern: RegExp): Element | null {
  let node: Element | null = element;
  while (node) {
    if (pattern.test(node.getAttribute("class") ?? "")) return node;
    node = node.parentElement;
  }
  return null;
}
