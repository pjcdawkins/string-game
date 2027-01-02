/**
 * A phone may drop a tab in the background, and load it again from its cache when the user
 * returns. If the site was deployed in between, that old page asks for files that are gone: the
 * server answers with the front page instead (wrangler.toml), and no retry can help, only a reload.
 */
const KEY = "reloadedFor:"; // and the address

/** Reload the page if the script at `url` is no longer on the server; once only for each. By default that is
 * the page's main script, which is renamed whenever one that it loads later is. */
export async function reloadIfReplaced(url: string = import.meta.url): Promise<void> {
  try {
    const answer = await fetch(url, { cache: "no-store" });
    const gone = answer.status === 404 || (answer.ok && !/javascript/.test(answer.headers.get("content-type") ?? ""));
    if (!gone || sessionStorage.getItem(KEY + url)) return;
    sessionStorage.setItem(KEY + url, "1"); // if this fails, better not to reload than to do so for ever
    location.reload();
  } catch {
    // offline, say: the page itself may be fine
  }
}
