import React, { useEffect, useState } from 'react';
import { ArrowLeft, Mic, Search as SearchIcon, X } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { ChannelItem, PlayRequest, SiteEntry, TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface SearchViewProps {
  onClose: () => void;
  onOpenTitle: (t: TitleItem) => void;
  onOpenSite: (s: SiteEntry) => void;
  onPlay: (req: PlayRequest) => void;
  onToast: (msg: string) => void;
}

export const SearchView: React.FC<SearchViewProps> = ({
  onClose,
  onOpenTitle,
  onOpenSite,
  onPlay,
  onToast
}) => {
  const { state, adultActive, addRecentSearch, recordIptvHistory } = useStore();
  const lang = state.settings.uiLang;

  const [query, setQuery] = useState('');
  const [movies, setMovies] = useState<TitleItem[]>([]);
  const [series, setSeries] = useState<TitleItem[]>([]);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [sites, setSites] = useState<SiteEntry[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setMovies([]);
      setSeries([]);
      setChannels([]);
      setSites([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        addRecentSearch(trimmed);
        const qLower = trimmed.toLowerCase();
        const [mRes, sRes, iptvRes, sitesRes] = await Promise.all([
          api.catalogList('movie', `search=${encodeURIComponent(trimmed)}`, state.settings.region, state.settings.aioUrl),
          api.catalogList('series', `search=${encodeURIComponent(trimmed)}`, state.settings.region, state.settings.aioUrl),
          api.iptvChannels(adultActive, state.settings.hideOfflineIptv),
          api.sites()
        ]);
        setMovies(mRes.items);
        setSeries(sRes.items);
        setChannels(
          iptvRes.channels
            .filter((c) => c.name.toLowerCase().includes(qLower) || c.group.toLowerCase().includes(qLower))
            .slice(0, 24)
        );

        const allSites: SiteEntry[] = [...state.favSites];
        for (const list of Object.values(sitesRes.rows)) allSites.push(...list);
        for (const list of Object.values(sitesRes.languages)) allSites.push(...list);
        const unique = new Map<string, SiteEntry>();
        for (const s of allSites) {
          if ((!s.adult || adultActive) && (s.name.toLowerCase().includes(qLower) || s.tags.toLowerCase().includes(qLower) || s.url.toLowerCase().includes(qLower))) {
            unique.set(s.url, s);
          }
        }
        setSites([...unique.values()].slice(0, 20));
      } finally {
        setLoading(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [query]);

  const startVoice = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      onToast('Ricerca vocale non supportata su questo browser');
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      start: () => void;
    };
    rec.lang = state.settings.uiLang === 'it' ? 'it-IT' : 'en-US';
    rec.onresult = (e) => {
      const txt = e.results?.[0]?.[0]?.transcript;
      if (txt) setQuery(txt);
    };
    rec.start();
  };

  const playChannel = async (ch: ChannelItem) => {
    try {
      recordIptvHistory(ch);
      const res = await api.iptvResolve(ch.url, ch.ua, ch.ref);
      onPlay({ streamUrl: res.proxiedUrl, directUrl: res.directUrl, title: ch.name, poster: ch.logo, isLive: true });
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div className="full-overlay">
      <div
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 10,
          background: 'rgba(14,12,19,0.9)',
          backdropFilter: 'blur(18px)',
          padding: 'calc(10px + var(--safe-top)) 14px 10px',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          borderBottom: '1px solid var(--line)'
        }}
      >
        <button className="icon-pill" onClick={onClose} type="button">
          <ArrowLeft size={18} />
        </button>
        <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center' }}>
          <SearchIcon size={16} style={{ position: 'absolute', left: 12, color: 'var(--muted)' }} />
          <input
            className="ios-input"
            style={{ paddingLeft: 36, paddingRight: 36 }}
            placeholder={t(lang, 'searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              style={{ position: 'absolute', right: 10, color: 'var(--muted)' }}
              type="button"
            >
              <X size={16} />
            </button>
          )}
        </div>
        <button className="icon-pill" onClick={startVoice} type="button">
          <Mic size={18} />
        </button>
      </div>

      {!query.trim() && state.recentSearches.length > 0 && (
        <div style={{ padding: 14 }}>
          <div style={{ fontSize: '0.82rem', color: 'var(--muted)', marginBottom: 8 }}>Ricerche recenti</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {state.recentSearches.map((r) => (
              <button key={r} className="chip" onClick={() => setQuery(r)} type="button">
                {r}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading && <div style={{ padding: 18, color: 'var(--muted)' }}>Ricerca in corso…</div>}

      {sites.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">Siti · {sites.length}</h3>
          </div>
          <div className="h-scroll">
            {sites.map((s) => (
              <button key={s.url} className="site-pill" onClick={() => onOpenSite(s)} type="button">
                <div className="site-pill-name">{s.name}</div>
                <div className="site-pill-tags">{s.tags || 'Web'}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {channels.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'channels')} · {channels.length}</h3>
          </div>
          <div className="h-scroll">
            {channels.map((ch) => (
              <button key={ch.url} className="site-pill" onClick={() => void playChannel(ch)} type="button">
                <div className="site-pill-name">{ch.name}</div>
                <div className="site-pill-tags">{ch.group || ch.source}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {movies.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'movies')} · {movies.length}</h3>
          </div>
          <div className="h-scroll">
            {movies.map((m) => (
              <PosterCard key={m.id} title={m} onPress={() => onOpenTitle(m)} />
            ))}
          </div>
        </section>
      )}

      {series.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'tv')} · {series.length}</h3>
          </div>
          <div className="h-scroll">
            {series.map((s) => (
              <PosterCard key={s.id} title={s} onPress={() => onOpenTitle(s)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
