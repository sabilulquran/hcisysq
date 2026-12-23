/**
 * Removes the only whitespace a browser itself removes around a cookie name or value: space and
 * tab. `String.prototype.trim` strips far more — U+00A0 among them, which is what a raw 0xA0 byte
 * becomes once Node has decoded the header — so a name the browser treated as something else
 * entirely, and therefore let any host on the domain set, would be read here as one of ours.
 * Every reader of a cookie header uses this, so the server and the browser agree on the name.
 */
export function trimCookieText(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/g, "");
}
