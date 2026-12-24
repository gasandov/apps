/** Whether a text is a web address, safe to open from the app (never `javascript:` or another scheme). */
export function isWebUrl(text: string): text is `http://${string}` | `https://${string}` {
  return /^https?:\/\/\S+$/i.test(text);
}
