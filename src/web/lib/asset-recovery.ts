/**
 * Recovers a page whose build files went missing (version skew).
 *
 * Workers Static Assets only serve the files of the version that answers the
 * request, so a deploy breaks two kinds of loads:
 *  - for up to a minute after a deploy, HTML from the new version can reach a
 *    browser whose asset request still lands on the previous version, which
 *    has no file by the new hash: the entry script 404s and the page never
 *    hydrates;
 *  - a tab opened before the deploy still holds the old HTML, and the old
 *    hashed chunks it lazy-loads are gone.
 *
 * Both recover by loading the page again. This inline script (in <head>,
 * before any module) reloads when a script or stylesheet under /assets/
 * fails, or when Vite reports a failed dynamic import. It backs off (1 s, 2 s,
 * 3 s) and stops after three reloads in a minute, so a real outage shows the
 * page's own error instead of looping. Without sessionStorage it never reloads.
 *
 * A reload keeps the URL, so a one-time value that is still unused (a reset
 * link's token on its first load) survives it. A page must take a value out of
 * the URL once it is spent (forgetSpentUrlValues below), or the reload would
 * send a used value again.
 */
const RELOAD_KEY = "kova:asset-reload";

export const ASSET_RECOVERY_SCRIPT = `(function(){
var K=${JSON.stringify(RELOAD_KEY)};
function recover(){
var n=0;
try{var v=JSON.parse(sessionStorage.getItem(K)||"null");if(v&&Date.now()-v.t<60000)n=v.n;
if(n>=3)return false;
sessionStorage.setItem(K,JSON.stringify({n:n+1,t:Date.now()}))}catch(e){return false}
setTimeout(function(){location.reload()},1000*(n+1));
return true}
addEventListener("error",function(e){var el=e.target;
if(!el||el===window||(el.tagName!=="SCRIPT"&&el.tagName!=="LINK"))return;
var u=el.src||el.href||"";
if(u.indexOf("/assets/")!==-1)recover()},true);
addEventListener("vite:preloadError",function(e){if(recover())e.preventDefault()})
})()`;

/**
 * Removes one-time values from the address bar once they are spent, so the
 * recovery reload above (or a manual one) never sends a used value again.
 * Uses replaceState, keeping the router's history state and the page as it is.
 * Every Kova page that reads a one-time value from its URL calls this when the
 * value is used or refused.
 */
export function forgetSpentUrlValues(
  names: readonly string[],
  win: Pick<Window, "location" | "history"> = window,
): void {
  const url = new URL(win.location.href);
  const before = url.search;
  for (const name of names) url.searchParams.delete(name);
  if (url.search === before) return;
  win.history.replaceState(win.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}
