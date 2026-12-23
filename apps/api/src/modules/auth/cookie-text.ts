/** Space or tab: the only whitespace a browser itself removes around a cookie name or value. */
function isCookieWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09;
}

/**
 * Removes space and tab from both ends, and nothing else. `String.prototype.trim` strips far more
 * — U+00A0 among them, which is what a raw 0xA0 byte becomes once Node has decoded the header — so
 * a name the browser treated as something else entirely, and therefore let any host on the domain
 * set, would be read here as one of ours. Every reader of a cookie header uses this, so the server
 * and the browser agree on the name.
 *
 * Two indexes rather than a regular expression: this runs on every request, before anyone is
 * authenticated, and `[ \t]+$` takes quadratic time on a long run of spaces in mid-text.
 */
export function trimCookieText(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && isCookieWhitespace(text.charCodeAt(start))) start += 1;
  while (end > start && isCookieWhitespace(text.charCodeAt(end - 1))) end -= 1;
  return text.slice(start, end);
}
