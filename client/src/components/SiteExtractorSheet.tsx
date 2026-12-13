import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Captions,
  Check,
  Copy,
  Download,
  ExternalLink,
  Link2,
  Pause,
  Play,
  Shield,
  ShieldOff,
  SkipBack,
  SkipForward,
  X
} from 'lucide-react';
import { api, type ExtractionState } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';

interface EmbedServer {
  name: string;
  url: string;
}

interface VttCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTime(ts: string): number {
  const parts = ts.trim().replace(',', '.').split(':');
  if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
  return 0;
}

function parseVttCues(vtt: string): VttCue[] {
  const cues: VttCue[] = [];
  const blocks = vtt.replace(/\r\n/g, '\n').split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.split('\n').filter(Boolean);
    const arrowIdx = lines.findIndex((l) => l.includes('-->'));
    if (arrowIdx < 0) continue;
    const [s, e] = lines[arrowIdx].split('-->').map((p) => p.trim().split(/\s+/)[0]);
    const text = lines
      .slice(arrowIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '');
    if (text) cues.push({ start: parseVttTime(s), end: parseVttTime(e), text });
  }
  return cues;
}

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

const SUB_LANGS = [
  { code: 'ita', label: 'Italiano' },
  { code: 'eng', label: 'English' },
  { code: 'spa', label: 'Español' },
  { code: 'fre', label: 'Français' },
  { code: 'ger', label: 'Deutsch' },
  { code: 'por', label: 'Português' },
  { code: 'ara', label: 'العربية' },
  { code: 'hin', label: 'हिन्दी' },
  { code: 'jpn', label: '日本語' }
];

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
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
  onToast?: (msg: string) => void;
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
  onToast,
  onClose
}) => {
  const { state } = useStore();
  const lang = state.settings.uiLang;

  const isDirectMedia = /\.(m3u8|mp4|mpd)(\?|$)/i.test(targetUrl);
  const hasCatalogIds = Boolean(tmdb || imdb);

  const [mode, setMode] = useState<'choose' | 'embed'>('choose');
  const [checking, setChecking] = useState(isDirectMedia);
  const [selectedServerIdx, setSelectedServerIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [sandboxOn, setSandboxOn] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const [sniffedUrl, setSniffedUrl] = useState<string | null>(null);
  const [sniffedReferer, setSniffedReferer] = useState<string>(targetUrl);

  // Embedded player subtitle search + synced overlay
  const [showSubsSheet, setShowSubsSheet] = useState(false);
  const [subLang, setSubLang] = useState(state.settings.subLang || 'ita');
  const [subSearching, setSubSearching] = useState(false);
  const [subResults, setSubResults] = useState<Array<{ url: string; lang: string; release: string; encoding: string; source: string }>>([]);
  const [cues, setCues] = useState<VttCue[]>([]);
  const [subClockSec, setSubClockSec] = useState(0);
  const [subClockRunning, setSubClockRunning] = useState(false);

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
          url: isSeries
            ? `https://vidlink.pro/tv/${tmdb}/${s}/${e}?primaryColor=ff3b5c&autoplay=true`
            : `https://vidlink.pro/movie/${tmdb}?primaryColor=ff3b5c&autoplay=true`
        });
        list.push({
          name: 'VidFast',
          url: isSeries
            ? `https://vidfast.pro/tv/${tmdb}/${s}/${e}?theme=ff3b5c&autoPlay=true`
            : `https://vidfast.pro/movie/${tmdb}?theme=ff3b5c&autoPlay=true`
        });
      }
      list.push({
        name: 'NontonGo',
        url: isSeries
          ? `https://www.nontongo.win/embed/tv/${id}/${s}/${e}`
          : `https://www.nontongo.win/embed/movie/${id}`
      });
      list.push({
        name: 'VidSrc',
        url: isSeries
          ? `https://vidsrc.me/embed/tv?${tmdb ? `tmdb=${tmdb}` : `imdb=${imdb}`}&season=${s}&episode=${e}`
          : `https://vidsrc.me/embed/movie?${tmdb ? `tmdb=${tmdb}` : `imdb=${imdb}`}`
      });
      list.push({
        name: '2Embed',
        url: isSeries
          ? `https://www.2embed.cc/embedtv/${id}&s=${s}&e=${e}`
          : `https://www.2embed.cc/embed/${id}`
      });
      list.push({
        name: 'MultiEmbed',
        url: isSeries
          ? `https://multiembed.mov/?video_id=${id}${tmdb ? '&tmdb=1' : ''}&s=${s}&e=${e}`
          : `https://multiembed.mov/?video_id=${id}${tmdb ? '&tmdb=1' : ''}`
      });
    }
    list.push({ name: `Sito: ${siteName}`, url: targetUrl });
    return list;
  }, [tmdb, imdb, mediaType, season, episode, siteName, targetUrl]);

  const activeServer = servers[selectedServerIdx] || servers[0];

  useEffect(() => {
    setSelectedServerIdx(0);
    setSniffedUrl(null);
    setCopied(false);
    setCues([]);
    setSubClockSec(0);
    setSubClockRunning(false);

    if (!isDirectMedia) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);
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
        setChecking(false);
        if (res.bestStream) onStreamFound(res);
      } catch {
        if (!cancelled) setChecking(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [targetUrl, season, episode, isDirectMedia]);

  // Subtitle overlay clock tick when running
  useEffect(() => {
    if (!subClockRunning || cues.length === 0) return;
    const id = window.setInterval(() => setSubClockSec((s) => s + 0.25), 250);
    return () => clearInterval(id);
  }, [subClockRunning, cues.length]);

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

  const activeCueText = useMemo(() => {
    if (cues.length === 0) return '';
    return cues
      .filter((c) => subClockSec >= c.start && subClockSec <= c.end)
      .map((c) => c.text)
      .join('\n');
  }, [cues, subClockSec]);

  const runSubSearch = async (searchLang: string) => {
    if (!imdb || !imdb.startsWith('tt')) {
      onToast?.('IMDb ID mancante per cercare sottotitoli');
      return;
    }
    setSubSearching(true);
    try {
      const res = await api.searchSubtitles(
        imdb,
        season || 0,
        episode || 0,
        searchLang,
        state.settings.subAddonUrl,
        state.settings.subdlKey
      );
      setSubResults(res.results);
    } catch {
      onToast?.('Errore durante la ricerca sottotitoli');
    } finally {
      setSubSearching(false);
    }
  };

  const loadSubtitleOverlay = async (subUrl: string, encoding = '', langCode = 'ita') => {
    try {
      const vttEndpoint = `/api/subtitles/vtt?url=${encodeURIComponent(subUrl)}&encoding=${encodeURIComponent(encoding)}&lang=${encodeURIComponent(langCode)}&season=${season || 0}&episode=${episode || 0}`;
      const res = await fetch(vttEndpoint);
      if (!res.ok) throw new Error('Load failed');
      const vttText = await res.text();
      const parsed = parseVttCues(vttText);
      if (parsed.length === 0) throw new Error('Empty subtitle');
      setCues(parsed);
      setSubClockSec(0);
      setSubClockRunning(true);
      setShowSubsSheet(false);
      onToast?.(`Sottotitoli attivi (${parsed.length} righe)`);
    } catch {
      onToast?.('Impossibile caricare questo sottotitolo');
    }
  };

  const handleCopyLink = async () => {
    const ok = await copyTextSafe(activeServer.url);
    if (ok) {
      setCopied(true);
      onToast?.('Link copiato! Incollalo su Brave Browser');
      window.setTimeout(() => setCopied(false), 2600);
    } else {
      onToast?.('Copia manualmente: ' + activeServer.url);
    }
  };

  const launchSniffedInPlayer = async () => {
    if (!sniffedUrl) return;
    const prox = await api.createProxySession(sniffedUrl, { Referer: sniffedReferer });
    onManualPlay(prox.proxiedUrl || sniffedUrl);
  };

  // 1) Loading direct stream check OR Pre-Play Choice Popup
  if (checking || mode === 'choose') {
    return (
      <div className="sheet-backdrop" onClick={onClose}>
        <div className="sheet" onClick={(e) => e.stopPropagation()}>
          <div className="sheet-handle" />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
            {poster && (
              <img src={poster} alt="" style={{ width: 54, height: 80, borderRadius: 10, objectFit: 'cover' }} />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 800, fontSize: '1.06rem' }}>{titleName || siteName}</div>
              <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginTop: 2 }}>
                {season && episode ? `Stagione ${season} · Episodio ${episode}` : hasCatalogIds ? 'Scegli come guardare' : siteName}
              </div>
            </div>
            <button className="icon-pill" onClick={onClose} type="button" aria-label="Chiudi">
              <X size={18} />
            </button>
          </div>

          {checking ? (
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
              <div style={{ fontWeight: 700, marginBottom: 4 }}>Avvio stream diretto…</div>
            </div>
          ) : (
            <>
              {/* Server Selector */}
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)', fontWeight: 600, marginBottom: 6 }}>
                Server
              </div>
              <div className="chips-row" style={{ padding: '0 0 12px' }}>
                {servers.map((srv, idx) => (
                  <button
                    key={srv.name}
                    className={`chip ${selectedServerIdx === idx ? 'active' : ''}`}
                    style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                    onClick={() => {
                      setSelectedServerIdx(idx);
                      setCopied(false);
                    }}
                    type="button"
                  >
                    {srv.name}
                  </button>
                ))}
              </div>

              {/* Main Choice Buttons */}
              <div style={{ display: 'grid', gap: 10 }}>
                <button className="btn-primary" onClick={() => setMode('embed')} type="button">
                  <Play size={17} />
                  Apri nel Player Integrato ({activeServer.name})
                </button>

                <button className="btn-secondary" onClick={() => void handleCopyLink()} type="button">
                  {copied ? <Check size={17} color="#3ddc84" /> : <Copy size={17} />}
                  {copied ? 'Link copiato! Incollalo su Brave' : 'Copia link (per Brave Browser)'}
                </button>

                <div style={{ display: 'flex', gap: 8 }}>
                  <a
                    href={activeServer.url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-secondary"
                    style={{ flex: 1, textDecoration: 'none', fontSize: '0.84rem' }}
                  >
                    <ExternalLink size={15} /> Apri in nuova scheda
                  </a>
                  <button
                    className="btn-secondary"
                    style={{ fontSize: '0.84rem' }}
                    onClick={() => setShowPasteBox((v) => !v)}
                    type="button"
                  >
                    <Link2 size={15} /> .m3u8
                  </button>
                </div>

                {showPasteBox && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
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
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // 2) Embedded Player View (with Server Switcher + Subtitle Overlay/Downloader)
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
        <button className="icon-pill" onClick={() => setMode('choose')} type="button" aria-label="Indietro">
          <ArrowLeft size={18} />
        </button>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: '0.92rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {titleName || siteName} {season && episode ? `· S${season} E${episode}` : ''}
          </div>
          <div style={{ fontSize: '0.72rem', color: sandboxOn ? '#3ddc84' : 'var(--muted)' }}>
            {activeServer.name} {sandboxOn ? '· Sandbox attivo' : '· Player integrato'}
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
        {imdb && imdb.startsWith('tt') && (
          <button
            className="icon-pill"
            style={cues.length > 0 ? { background: 'var(--accent-soft)', color: 'var(--accent)' } : undefined}
            onClick={() => {
              setShowSubsSheet(true);
              if (subResults.length === 0) void runSubSearch(subLang);
            }}
            type="button"
            title={t(lang, 'subtitles')}
            aria-label="Sottotitoli"
          >
            <Captions size={17} />
          </button>
        )}
        <button
          className="icon-pill"
          onClick={() => void handleCopyLink()}
          type="button"
          title="Copia link (per Brave)"
          aria-label="Copia link"
        >
          {copied ? <Check size={16} color="#3ddc84" /> : <Copy size={16} />}
        </button>
        <button
          className="icon-pill"
          style={sandboxOn ? { background: 'rgba(61, 220, 132, 0.2)', color: '#3ddc84' } : undefined}
          onClick={() => setSandboxOn((v) => !v)}
          type="button"
          title={sandboxOn ? 'Disattiva Blocca Popup (Sandbox)' : 'Attiva Blocca Popup (Sandbox)'}
          aria-label="Blocca Popup"
        >
          {sandboxOn ? <Shield size={16} /> : <ShieldOff size={16} />}
        </button>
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

      {/* Embedded Player Frame + Optional Synced Subtitle Overlay */}
      <div style={{ flex: 1, position: 'relative', background: '#000' }}>
        <iframe
          key={`${activeServer.url}-${sandboxOn ? 'sb' : 'full'}`}
          src={activeServer.url}
          title={activeServer.name}
          sandbox={sandboxOn ? 'allow-scripts allow-same-origin allow-forms allow-presentation' : undefined}
          allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
          allowFullScreen
          referrerPolicy="origin"
          style={{ width: '100%', height: '100%', border: 0, display: 'block', background: '#000' }}
        />

        {activeCueText && (
          <div
            style={{
              position: 'absolute',
              left: '6%',
              right: '6%',
              bottom: '12%',
              textAlign: 'center',
              pointerEvents: 'none',
              zIndex: 10
            }}
          >
            <span
              style={{
                display: 'inline-block',
                color: state.settings.subColor,
                fontSize: state.settings.subSize,
                fontWeight: 600,
                lineHeight: 1.35,
                padding: '4px 10px',
                borderRadius: 8,
                background: 'rgba(0, 0, 0, 0.72)',
                textShadow: '0 2px 4px rgba(0,0,0,0.95)'
              }}
            >
              {activeCueText}
            </span>
          </div>
        )}
      </div>

      {/* Compact Subtitle Sync Bar when overlay cues are active */}
      {cues.length > 0 && (
        <div
          style={{
            padding: '6px 12px',
            background: 'rgba(26, 23, 33, 0.96)',
            borderTop: '1px solid var(--line)',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: '0.78rem'
          }}
        >
          <button className="btn-secondary" style={{ padding: '4px 8px' }} onClick={() => setSubClockRunning((r) => !r)} type="button">
            {subClockRunning ? <Pause size={13} /> : <Play size={13} />}
          </button>
          <span style={{ fontVariantNumeric: 'tabular-nums', minWidth: 42 }}>{fmtClock(subClockSec)}</span>
          <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => setSubClockSec((s) => Math.max(0, s - 10))} type="button">-10s</button>
          <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => setSubClockSec((s) => Math.max(0, s - 1))} type="button">-1s</button>
          <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => setSubClockSec((s) => s + 1)} type="button">+1s</button>
          <button className="btn-secondary" style={{ padding: '4px 8px', fontSize: '0.75rem' }} onClick={() => setSubClockSec((s) => s + 10)} type="button">+10s</button>
          <button
            className="btn-secondary"
            style={{ marginLeft: 'auto', padding: '4px 8px', fontSize: '0.75rem', color: '#ff8080' }}
            onClick={() => {
              setCues([]);
              setSubClockRunning(false);
            }}
            type="button"
          >
            Off
          </button>
        </div>
      )}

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

      {/* Subtitles Search Sheet inside Embedded Player */}
      {showSubsSheet && (
        <div className="sheet-backdrop" onClick={() => setShowSubsSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>{t(lang, 'subtitles')} (OpenSubtitles & SubtitleDB)</h3>
              <button onClick={() => setShowSubsSheet(false)} type="button"><X size={18} /></button>
            </div>
            <div className="chips-row" style={{ padding: '0 0 10px' }}>
              {SUB_LANGS.map((l) => (
                <button
                  key={l.code}
                  className={`chip ${subLang === l.code ? 'active' : ''}`}
                  onClick={() => {
                    setSubLang(l.code);
                    void runSubSearch(l.code);
                  }}
                  type="button"
                >
                  {l.label}
                </button>
              ))}
            </div>
            {subSearching ? (
              <div style={{ padding: 16, color: 'var(--muted)' }}>Ricerca sottotitoli in corso…</div>
            ) : (
              <div style={{ display: 'grid', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
                {subResults.map((r, i) => {
                  const dlUrl = `/api/subtitles/vtt?url=${encodeURIComponent(r.url)}&encoding=${encodeURIComponent(r.encoding)}&lang=${encodeURIComponent(r.lang)}&season=${season || 0}&episode=${episode || 0}&download=1`;
                  return (
                    <div
                      key={`${r.url}-${i}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: 'var(--card)',
                        border: '1px solid var(--line)',
                        borderRadius: 12,
                        padding: '8px 10px'
                      }}
                    >
                      <button
                        style={{ flex: 1, textAlign: 'left', minWidth: 0 }}
                        onClick={() => void loadSubtitleOverlay(r.url, r.encoding, r.lang)}
                        type="button"
                      >
                        <div style={{ fontSize: '0.84rem', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {r.release}
                        </div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{r.source} · Tocca per overlay</div>
                      </button>
                      <a
                        href={dlUrl}
                        download="subtitles.vtt"
                        className="icon-pill"
                        title="Scarica .vtt"
                      >
                        <Download size={15} />
                      </a>
                    </div>
                  );
                })}
                {subResults.length === 0 && (
                  <div style={{ padding: 14, color: 'var(--muted)' }}>Nessun sottotitolo trovato per questa lingua.</div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
