import type { Request, Response } from 'express';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEFAULT_UA } from '../utils/http.js';
import { assertSafePublicUrl, sealProxyToken, unsealProxyToken } from '../utils/security.js';
import { isDomainBlocked } from './adblock.js';

export function buildWebProxyUrl(targetUrl: string, referer?: string): string {
  const token = sealProxyToken(targetUrl, referer ? { referer } : undefined, 3600);
  return `/api/web-proxy?t=${encodeURIComponent(token)}`;
}

function buildSnifferScript(targetUrl: string): string {
  const safeTarget = JSON.stringify(targetUrl);
  return `<script>
(function(){
  if(window.__orsoSniff)return; window.__orsoSniff=1;
  var TARGET=${safeTarget};
  var TARGET_ORIGIN=(new URL(TARGET)).origin;
  window.open=function(){return null;};

  // Prevent Next.js / React Router SecurityError inside proxy iframe
  try{
    var origPush=history.pushState;
    var origRepl=history.replaceState;
    history.pushState=function(s,t,u){try{return origPush.apply(this,arguments);}catch(e){}};
    history.replaceState=function(s,t,u){try{return origRepl.apply(this,arguments);}catch(e){}};
  }catch(e){}

  var report=function(u){
    if(!u||typeof u!=='string')return;
    try{u=new URL(u,TARGET).href;}catch(e){return;}
    if(/\\.(m3u8|mpd|mp4)(\\?|$)/i.test(u)||/m3u8/i.test(u)){
      window.parent.postMessage({type:'orso_stream',url:u,referer:TARGET},'*');
    }else if(/\\.(vtt|srt)(\\?|$)/i.test(u)){
      window.parent.postMessage({type:'orso_sub',url:u},'*');
    }
  };

  var toRelay=function(u){
    if(!u||typeof u!=='string')return u;
    if(u.indexOf('/api/')===0||u.indexOf(location.origin+'/api/')===0||u.indexOf('data:')===0||u.indexOf('blob:')===0)return u;
    try{
      var abs=new URL(u,TARGET).href;
      if(abs.indexOf('http')!==0)return u;
      report(abs);
      if(new URL(abs).origin!==location.origin){
        return location.origin+'/api/web-proxy/relay?ref='+encodeURIComponent(TARGET)+'&u='+encodeURIComponent(abs);
      }
      return abs;
    }catch(e){return u;}
  };

  var origFetch=window.fetch;
  if(origFetch){
    window.fetch=function(input,init){
      try{
        if(typeof input==='string'){
          input=toRelay(input);
        }else if(input&&input.url){
          var ru=toRelay(input.url);
          if(ru!==input.url)input=new Request(ru,input);
        }
      }catch(e){}
      return origFetch.call(this,input,init);
    };
  }

  var origOpen=XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open=function(m,u){
    try{arguments[1]=toRelay(u);}catch(e){}
    return origOpen.apply(this,arguments);
  };

  setInterval(function(){
    var vids=document.querySelectorAll('video,source,track');
    for(var i=0;i<vids.length;i++){
      var s=vids[i].currentSrc||vids[i].src;
      if(s)report(s);
    }
  },1000);
})();
</script>`;
}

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
      res.status(204).end();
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
    const cfMitigated = (upstream.headers.get('cf-mitigated') || '').toLowerCase();
    if (
      cfMitigated === 'challenge' ||
      /just a moment|attention required|verify you are human|cf-turnstile|challenges\.cloudflare\.com/i.test(html.slice(0, 6000))
    ) {
      res.status(423).setHeader('Content-Type', 'text/html; charset=utf-8').send(
        `<html><body style="margin:0;background:#0e0c13;color:#f4f2f7;font-family:system-ui;display:grid;place-items:center;height:100vh;padding:24px;text-align:center"><div><h3 style="margin:0 0 8px">Cloudflare ha bloccato l'IP del server</h3><p style="color:#9690a3;font-size:14px;max-width:360px">Questo sito richiede il tuo IP diretto. Usa il selettore Server in alto oppure apri il sito direttamente.</p></div></body></html>`
      );
      return;
    }
    const baseTag = `<base href="${finalUrl.replace(/"/g, '&quot;')}">`;
    const sniffer = buildSnifferScript(finalUrl);

    html = html
      .replace(/<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/gi, '')
      .replace(/<head[^>]*>/i, (m) => `${m}${baseTag}${sniffer}`);

    if (!/<head/i.test(html)) {
      html = `${baseTag}${sniffer}${html}`;
    }

    res.removeHeader('X-Frame-Options');
    res.setHeader(
      'Content-Security-Policy',
      "default-src * 'unsafe-inline' 'unsafe-eval' data: blob:; frame-ancestors 'self';"
    );
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    res.status(502).send(`<html><body style="background:#0e0c13;color:#f4f2f7;font-family:system-ui;padding:24px"><h3>Impossibile caricare il sito nel browser integrato</h3><p>${(err as Error).message}</p></body></html>`);
  }
}

export async function handleWebProxyRelay(req: Request, res: Response): Promise<void> {
  const targetUrl = String(req.query.u ?? '');
  const ref = String(req.query.ref ?? '');
  if (!/^https?:\/\//i.test(targetUrl)) {
    res.status(400).send('Invalid URL');
    return;
  }
  try {
    const parsed = await assertSafePublicUrl(targetUrl);
    if (isDomainBlocked(parsed.hostname)) {
      res.status(204).end();
      return;
    }
    let origin = `${parsed.protocol}//${parsed.host}`;
    if (ref) {
      try {
        origin = new URL(ref).origin;
      } catch {
        // ignore
      }
    }
    const headers: Record<string, string> = {
      'User-Agent': DEFAULT_UA,
      Accept: req.headers.accept || '*/*',
      Origin: origin,
      Referer: ref || origin
    };
    const upstream = await fetch(targetUrl, {
      method: req.method === 'POST' ? 'POST' : 'GET',
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    if (upstream.url && upstream.url !== targetUrl) {
      await assertSafePublicUrl(upstream.url);
    }
    res.status(upstream.status);
    const ct = upstream.headers.get('content-type');
    if (ct) res.setHeader('Content-Type', ct);
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!upstream.body) {
      res.end();
      return;
    }
    const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
    await pipeline(nodeStream, res).catch(() => undefined);
  } catch (err) {
    if (!res.headersSent) res.status(502).send(`Relay error: ${(err as Error).message}`);
  }
}
