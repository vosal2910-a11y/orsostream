import React, { useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink, Globe, Play, ShieldCheck, X } from 'lucide-react';
import { api, type ExtractionState } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';

interface SiteExtractorSheetProps {
  siteName: string;
  targetUrl: string;
  titleName?: string;
  poster?: string;
  query?: string;
  season?: number;
  episode?: number;
  audio?: string;
  onStreamFound: (state: ExtractionState) => void;
  onManualPlay: (streamUrl: string) => void;
  onClose: () => void;
}

export const SiteExtractorSheet: React.FC<SiteExtractorSheetProps> = ({
  siteName,
  targetUrl,
  titleName,
  poster,
  query,
  season,
  episode,
  audio,
  onStreamFound,
  onManualPlay,
  onClose
}) => {
  const { state } = useStore();
  const lang = state.settings.uiLang;
  const [ext, setExt] = useState<ExtractionState | null>(null);
  const [loading, setLoading] = useState(true);
  const [manualUrl, setManualUrl] = useState('');
  const [inAppProxyUrl, setInAppProxyUrl] = useState<string | null>(null);
  const [sniffedUrl, setSniffedUrl] = useState<string | null>(null);
  const [sniffedReferer, setSniffedReferer] = useState<string>(targetUrl);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void (async () => {
      try {
        const res = await api.startExtraction({
          url: targetUrl,
          siteName,
          query,
          season,
          episode,
          audio,
          lightPages: state.settings.lightPages,
          adBlock: state.settings.adBlock
        });
        if (cancelled) return;
        setExt(res);
        setLoading(false);
        if (res.bestStream) {
          onStreamFound(res);
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetUrl]);

  // Listen for stream URLs sniffed by the in-app Ad-Free WebProxy iframe
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'orso_stream' && typeof d.url === 'string') {
        setSniffedUrl(d.url);
        if (typeof d.referer === 'string') setSniffedReferer(d.referer);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const openInAppBrowser = async () => {
    try {
      const res = await api.getWebProxyUrl(targetUrl, targetUrl);
      setInAppProxyUrl(res.proxyUrl);
    } catch {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const launchSniffedInPlayer = async () => {
    if (!sniffedUrl) return;
    const prox = await api.createProxySession(sniffedUrl, { Referer: sniffedReferer });
    onManualPlay(prox.proxiedUrl || sniffedUrl);
  };

  if (inAppProxyUrl) {
    return (
      <div className="full-overlay" style={{ zIndex: 90, paddingBottom: 0, display: 'flex', flexDirection: 'column' }}>
        <div
          style={{
            padding: 'calc(8px + var(--safe-top)) 12px 8px',
            background: 'rgba(14,12,19,0.95)',
            borderBottom: '1px solid var(--line)',
            display: 'flex',
            alignItems: 'center',
            gap: 10
          }}
        >
          <button className="icon-pill" onClick={() => setInAppProxyUrl(null)} type="button">
            <ArrowLeft size={18} />
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '0.9rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {siteName} · Ad-Free
            </div>
            <div style={{ fontSize: '0.72rem', color: '#3ddc84', display: 'flex', alignItems: 'center', gap: 4 }}>
              <ShieldCheck size={12} /> Popup & AdBlock HaGeZi attivi
            </div>
          </div>
          {sniffedUrl ? (
            <button
              className="btn-primary"
              style={{ padding: '8px 14px', fontSize: '0.82rem', borderRadius: 999 }}
              onClick={() => void launchSniffedInPlayer()}
              type="button"
            >
              <Play size={14} /> OrsoPlayer
            </button>
          ) : (
            <a
              href={targetUrl}
              target="_blank"
              rel="noreferrer"
              className="icon-pill"
              title="Apri su Safari"
            >
              <ExternalLink size={16} />
            </a>
          )}
          <button className="icon-pill" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>
        <iframe
          src={inAppProxyUrl}
          title={siteName}
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
          style={{ flex: 1, width: '100%', border: 0, background: '#000' }}
        />
      </div>
    );
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
          {poster && (
            <img src={poster} alt="" style={{ width: 52, height: 76, borderRadius: 10, objectFit: 'cover' }} />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>{titleName || siteName}</div>
            <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
              {siteName} {season && episode ? `· S${season} E${episode}` : ''}
            </div>
          </div>
          <button className="icon-pill" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </div>

        <div
          style={{
            background: 'var(--card)',
            border: '1px solid var(--line)',
            borderRadius: 14,
            padding: 16,
            textAlign: 'center',
            marginBottom: 14
          }}
        >
          {loading ? (
            <>
              <div style={{ fontSize: 28, marginBottom: 8 }}>{state.settings.loadingCats ? '🐱' : '⚡'}</div>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Estrazione stream senza pubblicità…</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                Analisi embed, unpack statico sicuro & blocco ads HaGeZi
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                {ext?.status === 'cloudflare_blocked'
                  ? 'Verifica Cloudflare richiesta sul sito'
                  : ext?.stepMessage || 'Pronto per apertura in-app'}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', lineHeight: 1.4 }}>
                Apri nel Browser Ad-Free integrato per avviare il video senza popup e passare subito a OrsoPlayer con sottotitoli.
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          <button className="btn-primary" onClick={() => void openInAppBrowser()} type="button">
            <Globe size={16} />
            Apri Browser Ad-Free in-app ({siteName})
          </button>

          <a
            href={targetUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={16} />
            {t(lang, 'openSiteDirect')} (Safari)
          </a>

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="ios-input"
              placeholder={t(lang, 'pasteStreamHint')}
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
            />
            <button
              className="btn-secondary"
              onClick={async () => {
                if (!manualUrl.trim()) return;
                const prox = await api.createProxySession(manualUrl.trim(), { Referer: targetUrl });
                onManualPlay(prox.proxiedUrl || manualUrl.trim());
              }}
              type="button"
            >
              <Play size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
