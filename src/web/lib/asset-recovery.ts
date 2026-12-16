/**
 * Recovers a page whose build files went missing (version skew).
 *
 * Workers Static Assets only serve the files of the version that answers the
 * request, so a deploy breaks two kinds of loads:
 *  - for a few minutes after a deploy, HTML from the new version can reach a
 *    browser whose asset requests still land on the previous version, which
 *    has no files by the new hashes: a chunk 404s and the page never hydrates;
 *  - a tab opened before the deploy still holds the old HTML, and the old
 *    hashed chunks it lazy-loads are gone.
 *
 * This inline script (in <head>, before any module) catches a script or
 * stylesheet under /assets/ that fails to load, and Vite's report of a failed
 * dynamic import, then tries again on a time budget: 3 minutes from the first
 * failure, waiting 1, 2, 4 and 8 s, then every 15 s. Each attempt is a new
 * request, so it can land on the new version.
 *  - A stylesheet is retried in place, under a cache-busting query.
 *  - A script or dynamic import reloads the page. Retrying it in place can't
 *    work: the browser keeps a failed module fetch for the page's lifetime,
 *    and loading a chunk again under a new URL would start a second copy of
 *    the app.
 * While it waits it covers the page with "Kova was just updated, loading…".
 * When the budget runs out it shows that the page could not load, with a
 * Reload button that starts a fresh budget. A page that loads without a
 * failure clears the budget. Without sessionStorage it never reloads.
 *
 * A reload keeps the URL, so a one-time value that is still unused (a reset
 * link's token on its first load) survives it. A page must take a value out of
 * the URL once it is spent (forgetSpentUrlValues below), or the reload would
 * send a used value again.
 */
const RETRY_KEY = "kova:asset-retry";

export const ASSET_RECOVERY_SCRIPT = `(function(){
var K=${JSON.stringify(RETRY_KEY)},BUDGET=180000,STEPS=[1000,2000,4000,8000],STEP=15000;
var timer=0,failed=false,box=null;
function show(text,reload){
var put=function(){
if(!box){box=document.createElement("div");box.setAttribute("role","status");
box.setAttribute("style","position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:Canvas;color:CanvasText;font:15px system-ui,sans-serif");
document.body.appendChild(box)}
box.textContent=text;
if(reload){var b=document.createElement("button");b.type="button";b.textContent="Reload";
b.setAttribute("style","font:inherit;padding:8px 16px;border-radius:8px;border:1px solid GrayText;background:ButtonFace;color:ButtonText;cursor:pointer");
b.onclick=function(){try{sessionStorage.removeItem(K)}catch(e){}location.reload()};box.appendChild(b)}};
if(document.body)put();else addEventListener("DOMContentLoaded",put)}
function recover(retry){
failed=true;
if(timer)return true;
var now=Date.now(),v;
try{v=JSON.parse(sessionStorage.getItem(K)||"null");if(!v||now-v.f>600000)v={f:now,n:0}}catch(e){return false}
if(now-v.f>=BUDGET){show("Kova could not finish loading.",true);return false}
try{sessionStorage.setItem(K,JSON.stringify({f:v.f,n:v.n+1}))}catch(e){return false}
if(!retry)show("Kova was just updated, loading\u2026",false);
timer=setTimeout(function(){timer=0;if(retry)retry(v.n+1);else location.reload()},v.n<STEPS.length?STEPS[v.n]:STEP);
return true}
addEventListener("error",function(e){var el=e.target;
if(!el||el===window||(el.tagName!=="SCRIPT"&&el.tagName!=="LINK"))return;
var u=el.src||el.href||"";
if(u.indexOf("/assets/")===-1)return;
if(el.tagName==="LINK"&&el.rel==="stylesheet")recover(function(n){var c=el.cloneNode();c.href=u.split("?")[0]+"?retry="+n;el.replaceWith(c);el=c});
else recover()},true);
addEventListener("vite:preloadError",function(e){if(recover())e.preventDefault()});
addEventListener("load",function(){if(!failed)try{sessionStorage.removeItem(K)}catch(e){}})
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
