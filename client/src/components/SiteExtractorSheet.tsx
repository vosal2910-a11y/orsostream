import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ExternalLink, Link2, Play, ShieldCheck, SkipBack, SkipForward, X } from 'lucide-react';
import { api, type ExtractionState } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';

interface EmbedServer {
  name: string;
  url: string;
}

interface SiteExtractorSheetProps {
  siteName: string;
  targetUrl: string;
  titleName?: string;
  poster?: string;
  imdb?: string;
  tmdb?: string;
  mediaType?: 'movie' | 'series';
  episodes?: Array<{ season: number; number: number; title: string }>;
  query?: string;
  season?: number;
  episode?: number;
  audio?: string;
  onSelectEpisode?: (s: number, e: number) => void;
  onStreamFound: (state: ExtractionState) => void;
  onManualPlay: (streamUrl: string) => void;
  onClose: () => void;
}

export const SiteExtractorSheet: React.FC<SiteExtractorSheetProps> = ({
  siteName,
  targetUrl,
  titleName,
  poster,
  imdb,
  tmdb,
  mediaType,
  episodes,
  query,
  season,
  episode,
  audio,
  onSelectEpisode,
  onStreamFound,
  onManualPlay,
  onClose
}) => {
  const { state } = useStore();
  const lang = state.settings.uiLang;

  const [checking, setChecking] = useState(true);
  const [ext, setExt] = useState<ExtractionState | null>(null);
  const [selectedServerIdx, setSelectedServerIdx] = useState(0);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [sniffedUrl, setSniffedUrl] = useState<string | null>(null);
  const [sniffedReferer, setSniffedReferer] = useState<string>(targetUrl);

  const servers = useMemo<EmbedServer[]>(() => {
    const list: EmbedServer[] = [];
    const s = season || 1;
    const e = episode || 1;
    const isSeries = mediaType === 'series' || Boolean(season && episode);
    const id = tmdb || imdb || '';

    if (id) {
      if (tmdb) {
        list.push({
          name: 'VidLink',
          url: isSeries ? `https://vidlink.pro/tv/${tmdb}/${s}/${e}` : `https://vidlink.pro/movie/${tmdb}`
        });
      }
      list.push({
        name: 'VidSrc',
        url: isSeries
          ? `https://vidsrc.cc/v2/embed/tv/${imdb || tmdb}/${s}/${e}`
          : `https://vidsrc.cc/v2/embed/movie/${imdb || tmdb}`
      });
      list.push({
        name: 'AutoEmbed',
        url: isSeries
          ? `https://player.autoembed.cc/embed/tv/${id}/${s}/${e}`
          : `https://player.autoembed.cc/embed/movie/${id}`
      });
      list.push({
        name: 'VidSrc.xyz',
        url: isSeries
          ? `https://vidsrc.xyz/embed/tv/${imdb || tmdb}/${s}/${e}`
          : `https://vidsrc.xyz/embed/movie/${imdb || tmdb}`
      });
    }
    list.push({ name: `Sito: ${siteName}`, url: targetUrl });
    return list;
  }, [tmdb, imdb, mediaType, season, episode, siteName, targetUrl]);

  const activeServer = servers[selectedServerIdx] || servers[0];

  useEffect(() => {
    let cancelled = false;
    setChecking(true);
    setSelectedServerIdx(0);
    setSniffedUrl(null);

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
        setChecking(false);
        if (res.bestStream) {
          onStreamFound(res);
        }
      } catch {
        if (!cancelled) setChecking(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetUrl, season, episode]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      const d = ev.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'orso_stream' && typeof d.url === 'string') {
        setSniffedUrl(d.url);
        if (typeof d.referer === 'string') setSniffedReferer(d.referer);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const currentEpIdx = useMemo(() => {
    if (!episodes || !season || !episode) return -1;
    return episodes.findIndex((ep) => ep.season === season && ep.number === episode);
  }, [episodes, season, episode]);

  const prevEp = currentEpIdx > 0 ? episodes?.[currentEpIdx - 1] : null;
  const nextEp =
    currentEpIdx >= 0 && episodes && currentEpIdx < episodes.length - 1 ? episodes[currentEpIdx + 1] : null;

  const launchSniffedInPlayer = async () => {
    if (!sniffedUrl) return;
    const prox = await api.createProxySession(sniffedUrl, { Referer: sniffedReferer });
    onManualPlay(prox.proxiedUrl || sniffedUrl);
  };

  if (checking) {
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
              padding: 18,
              textAlign: 'center'
            }}
          >
            <div style={{ fontSize: 28, marginBottom: 8 }}>{state.settings.loadingCats ? '🐱' : '⚡'}</div>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Ricerca stream diretto…</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
              {ext?.stepMessage || 'Analisi HLS senza pubblicità'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="full-overlay" style={{ zIndex: 90, paddingBottom: 0, display: 'flex', flexDirection: 'column', background: '#000' }}>
      {/* Top Bar */}
      <div
        style={{
          padding: 'calc(8px + var(--safe-top)) 12px 8px',
          background: 'rgba(14,12,19,0.96)',
          borderBottom: '1px solid var(--line)',
          display: 'flex',
          alignItems: 'center',
          gap: 8
        }}
      >
        <button className="icon-pill" onClick={onClose} type="button" aria-label="Indietro">
          <ArrowLeft size={18} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '0.92rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {titleName || siteName} {season && episode ? `· S${season} E${episode}` : ''}
          </div>
          <div style={{ fontSize: '0.72rem', color: '#3ddc84', display: 'flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={12} /> Popup & Redirect Bloccati ({activeServer.name})
          </div>
        </div>
        {sniffedUrl && (
          <button
            className="btn-primary"
            style={{ padding: '7px 12px', fontSize: '0.8rem', borderRadius: 999 }}
            onClick={() => void launchSniffedInPlayer()}
            type="button"
          >
            <Play size={14} /> OrsoPlayer
          </button>
        )}
        <button
          className="icon-pill"
          onClick={() => setShowPasteBox((v) => !v)}
          type="button"
          title={t(lang, 'pasteStreamHint')}
        >
          <Link2 size={16} />
        </button>
        <a
          href={activeServer.url}
          target="_blank"
          rel="noreferrer"
          className="icon-pill"
          title={t(lang, 'openSiteDirect')}
        >
          <ExternalLink size={16} />
        </a>
        <button className="icon-pill" onClick={onClose} type="button" aria-label="Chiudi">
          <X size={18} />
        </button>
      </div>

      {/* Server Switcher Bar */}
      <div
        className="chips-row"
        style={{
          background: 'rgba(18,14,26,0.94)',
          borderBottom: '1px solid var(--line)',
          paddingTop: 6,
          paddingBottom: 6
        }}
      >
        {servers.map((srv, idx) => (
          <button
            key={srv.name}
            className={`chip ${selectedServerIdx === idx ? 'active' : ''}`}
            style={{ padding: '5px 12px', fontSize: '0.78rem' }}
            onClick={() => setSelectedServerIdx(idx)}
            type="button"
          >
            {srv.name}
          </button>
        ))}
      </div>

      {/* Optional Paste .m3u8/.mp4 Bar */}
      {showPasteBox && (
        <div style={{ padding: '8px 12px', background: 'var(--surface)', borderBottom: '1px solid var(--line)', display: 'flex', gap: 8 }}>
          <input
            className="ios-input"
            placeholder={t(lang, 'pasteStreamHint')}
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
          />
          <button
            className="btn-primary"
            onClick={async () => {
              if (!manualUrl.trim()) return;
              const prox = await api.createProxySession(manualUrl.trim(), { Referer: activeServer.url });
              onManualPlay(prox.proxiedUrl || manualUrl.trim());
            }}
            type="button"
          >
            <Play size={16} />
          </button>
        </div>
      )}

      {/* Popup-Blocked Sandbox Embed Frame (runs on user's residential IP -> bypasses Render datacenter Cloudflare blocks cleanly) */}
      <div style={{ flex: 1, position: 'relative', background: '#000' }}>
        <iframe
          key={activeServer.url}
          src={activeServer.url}
          title={activeServer.name}
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="no-referrer"
          style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#000' }}
        />
      </div>

      {/* Series Prev / Next Episode Bar */}
      {(prevEp || nextEp) && onSelectEpisode && (
        <div
          style={{
            padding: '8px 14px calc(8px + var(--safe-bottom))',
            background: 'rgba(14,12,19,0.96)',
            borderTop: '1px solid var(--line)',
            display: 'flex',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <button
            className="btn-secondary"
            style={{ flex: 1, padding: '8px 12px', fontSize: '0.82rem', opacity: prevEp ? 1 : 0.35 }}
            disabled={!prevEp}
            onClick={() => prevEp && onSelectEpisode(prevEp.season, prevEp.number)}
            type="button"
          >
            <SkipBack size={15} /> {prevEp ? `S${prevEp.season} E${prevEp.number}` : 'Prec.'}
          </button>
          <button
            className="btn-secondary"
            style={{ flex: 1, padding: '8px 12px', fontSize: '0.82rem', opacity: nextEp ? 1 : 0.35 }}
            disabled={!nextEp}
            onClick={() => nextEp && onSelectEpisode(nextEp.season, nextEp.number)}
            type="button"
          >
            {nextEp ? `S${nextEp.season} E${nextEp.number}` : 'Succ.'} <SkipForward size={15} />
          </button>
        </div>
      )}
    </div>
  );
};
