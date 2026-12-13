import React, { useEffect, useState } from 'react';
import { ExternalLink, Play, X } from 'lucide-react';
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
  const [manualUrl, setManualUrl] = useState('');

  useEffect(() => {
    let cancelled = false;
    let pollId: number | null = null;
    let sessionId = '';

    void (async () => {
      try {
        const started = await api.startExtraction({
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
        sessionId = started.id;
        setExt(started);

        if (started.bestStream) {
          onStreamFound(started);
          return;
        }

        if (started.playwrightAvailable) {
          pollId = window.setInterval(async () => {
            try {
              const s = await api.pollExtraction(sessionId);
              if (cancelled) return;
              setExt(s);
              if (s.bestStream) {
                if (pollId) clearInterval(pollId);
                onStreamFound(s);
              } else if (['cloudflare_blocked', 'manual_required', 'failed'].includes(s.status)) {
                if (pollId) clearInterval(pollId);
              }
            } catch {
              // ignore
            }
          }, 800);
        }
      } catch {
        // fallback manual
      }
    })();

    return () => {
      cancelled = true;
      if (pollId) clearInterval(pollId);
    };
  }, [targetUrl]);

  const isWorking = ext && ['starting', 'loading', 'searching', 'playing'].includes(ext.status);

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
          {isWorking ? (
            <>
              <div style={{ fontSize: 28, marginBottom: 8 }}>{state.settings.loadingCats ? '🐱' : '⏳'}</div>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{ext?.stepMessage || 'Caricamento…'}</div>
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                Estrazione automatica stream HLS & blocco pubblicità attivi
              </div>
            </>
          ) : (
            <>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>
                {ext?.status === 'cloudflare_blocked'
                  ? 'Verifica Cloudflare richiesta sul sito'
                  : ext?.playwrightAvailable === false
                    ? 'Modalità browser diretto'
                    : ext?.stepMessage || 'Pronto per apertura diretta'}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', lineHeight: 1.4 }}>
                Apri il sito su Safari iOS oppure incolla qui il link diretto dello stream (.m3u8 / .mp4) per riprodurlo in OrsoPlayer con AirPlay e sottotitoli.
              </div>
            </>
          )}
        </div>

        <div style={{ display: 'grid', gap: 10 }}>
          <a
            href={targetUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-primary"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={16} />
            {t(lang, 'openSiteDirect')} ({siteName})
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
