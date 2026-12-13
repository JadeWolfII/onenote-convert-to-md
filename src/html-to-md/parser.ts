import { decodeEntities } from "./entities.ts";
import type { Element, Node } from "./types.ts";

export function parseHtml(html: string): Element {
  const root: Element = { type: "element", name: "#root", attrs: {}, children: [] };
  const stack: Element[] = [root];
  const top = () => stack[stack.length - 1];
  const pushText = (raw: string) => {
    if (raw) top().children.push({ type: "text", text: decodeEntities(raw) });
  };

  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      pushText(html.slice(i));
      break;
    }
    if (lt > i) pushText(html.slice(i, lt));
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt);
      i = end === -1 ? html.length : end + 1;
      continue;
    }
    const gt = findTagEnd(html, lt);
    if (gt === -1) {
      pushText(html.slice(lt));
      break;
    }
    const tag = html.slice(lt + 1, gt);
    i = gt + 1;
    if (tag.startsWith("/")) {
      // namespaced tags (m:oMath, svg:rect, …) open as their prefix ("m")
      // because the name regex stops at ":" — strip the suffix here too so
      // the closing tag matches the open element
      const name = tag.slice(1).trim().toLowerCase().split(":")[0];
      for (let s = stack.length - 1; s > 0; s--) {
        if (stack[s].name === name) {
          stack.length = s;
          break;
        }
      }
      continue;
    }
    const selfClosing = tag.endsWith("/");
    const body = selfClosing ? tag.slice(0, -1) : tag;
    const m = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(body);
    if (!m) continue;
    const name = m[1].toLowerCase();
    const el: Element = { type: "element", name, attrs: parseAttrs(body.slice(m[1].length)), children: [] };
    top().children.push(el);
    if (!selfClosing && !VOID.has(name)) stack.push(el);
  }
  return root;
}

export function parseAttrs(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][a-zA-Z0-9_:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    const value = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[m[1].toLowerCase()] = decodeEntities(value);
  }
  return attrs;
}

/** Finds the `>` closing a tag, skipping quoted attribute values. */

/** Finds the `>` closing a tag, skipping quoted attribute values. */
export function findTagEnd(html: string, from: number): number {
  let quote = "";
  for (let i = from + 1; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

export const VOID = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

export const SKIP = new Set([
  "script", "style", "head", "title", "meta", "link", "noscript", "template",
  // OMML equation markup — `m:oMath` etc. parse as name "m" (the tag-name
  // regex stops at ":"); the equation itself comes through as an <img>
  // sibling, which the normal image pipeline keeps.
  "m",
]);
