import type { Request, Response } from 'express';
import { DEFAULT_UA } from '../utils/http.js';
import { assertSafePublicUrl, sealProxyToken, unsealProxyToken } from '../utils/security.js';
import { isDomainBlocked } from './adblock.js';

export function buildWebProxyUrl(targetUrl: string, referer?: string): string {
  const token = sealProxyToken(targetUrl, referer ? { referer } : undefined, 3600);
  return `/api/web-proxy?t=${encodeURIComponent(token)}`;
}

// Injected inside proxied pages: blocks popups, sniffs m3u8/mp4/vtt/srt via fetch/XHR/DOM, and notifies parent OrsoPlayer
const SNIFFER_SCRIPT = `
<script>
(function(){
  if(window.__orsoSniff)return; window.__orsoSniff=1;
  window.open=function(){return null;};
  var report=function(u,kind){
    if(!u||typeof u!=='string')return;
    try{u=new URL(u,location.href).href;}catch(e){return;}
    if(/\\.(m3u8|mpd|mp4)(\\?|$)/i.test(u)||/m3u8/i.test(u)){
      window.parent.postMessage({type:'orso_stream',url:u,referer:location.href},'*');
    }else if(/\\.(vtt|srt)(\\?|$)/i.test(u)){
      window.parent.postMessage({type:'orso_sub',url:u},'*');
    }
  };
  var origFetch=window.fetch;
  if(origFetch){
    window.fetch=function(input,init){
      var u=typeof input==='string'?input:(input&&input.url)||'';
      report(u);
      return origFetch.apply(this,arguments);
    };
  }
  var origOpen=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(m,u){
    report(u);
    return origOpen.apply(this,arguments);
  };
  setInterval(function(){
    var vids=document.querySelectorAll('video,source,track');
    for(var i=0;i<vids.length;i++){
      var s=vids[i].currentSrc||vids[i].src;
      if(s)report(s);
    }
  },1200);
})();
</script>
`;

export async function handleWebProxy(req: Request, res: Response): Promise<void> {
  const token = String(req.query.t ?? '');
  const payload = unsealProxyToken(token);
  if (!payload) {
    res.status(403).send('Invalid or expired web proxy token');
    return;
  }

  try {
    const parsed = await assertSafePublicUrl(payload.u);
    if (isDomainBlocked(parsed.hostname)) {
      res.status(204).end(); // Blocked by HaGeZi AdBlock
      return;
    }

    const upstream = await fetch(payload.u, {
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        ...(payload.h?.referer ? { Referer: payload.h.referer } : {})
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });

    const finalUrl = upstream.url || payload.u;
    await assertSafePublicUrl(finalUrl);
    const ct = (upstream.headers.get('content-type') || '').toLowerCase();

    if (!ct.includes('text/html')) {
      const buf = Buffer.from(await upstream.arrayBuffer());
      if (ct) res.setHeader('Content-Type', ct);
      res.status(upstream.status).send(buf);
      return;
    }

    let html = await upstream.text();
    const baseTag = `<base href="${finalUrl.replace(/"/g, '&quot;')}">`;

    // Strip meta CSP / frame-busting & inject sniffer + base href
    html = html
      .replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '')
      .replace(/<head[^>]*>/i, (m) => `${m}${baseTag}${SNIFFER_SCRIPT}`);

    if (!/<head/i.test(html)) {
      html = `${baseTag}${SNIFFER_SCRIPT}${html}`;
    }

    // Allow embedding inside Orso Stream's in-app ad-free viewer
    res.removeHeader('X-Frame-Options');
    res.setHeader(
      'Content-Security-Policy',
      "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self';"
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    res.status(502).send(`Web proxy error: ${(err as Error).message}`);
  }
}
