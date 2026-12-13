import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpDown, Play, RotateCcw, Youtube } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { normalizeTitleKey, useStore } from '../store/appStore';
import type { SiteEntry, TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface TitleDetailViewProps {
  initialTitle: TitleItem;
  onClose: () => void;
  onOpenTitle: (title: TitleItem) => void;
  onWatch: (opts: {
    title: TitleItem;
    site: SiteEntry;
    season?: number;
    episode?: number;
    audio?: string;
    startPosSec?: number;
  }) => void;
  onToast: (msg: string) => void;
}

export const TitleDetailView: React.FC<TitleDetailViewProps> = ({
  initialTitle,
  onClose,
  onOpenTitle,
  onWatch,
  onToast
}) => {
  const { state, isInMyList, toggleMyList, isFavSite, setSiteOrder } = useStore();
  const lang = state.settings.uiLang;

  const [detail, setDetail] = useState<TitleItem>(initialTitle);
  const [sites, setSites] = useState<SiteEntry[]>([]);
  const [deeplinks, setDeeplinks] = useState<Record<string, Record<string, unknown>>>({});
  const [selectedSite, setSelectedSite] = useState<SiteEntry | null>(null);
  const [selectedSeason, setSelectedSeason] = useState(1);
  const [epLimit, setEpLimit] = useState(50);
  const [recs, setRecs] = useState<TitleItem[]>([]);
  const [showTrailer, setShowTrailer] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [animeAudio, setAnimeAudio] = useState<'sub' | 'dub'>('sub');

  useEffect(() => {
    void (async () => {
      const [detRes, sitesRes, recsRes] = await Promise.all([
        api.titleDetail(initialTitle.type, initialTitle.id, state.settings.region, state.settings.aioUrl).catch(() => null),
        api.sites(),
        api.recs(initialTitle.type, initialTitle.id).catch(() => ({ items: [] }))
      ]);

      const full = detRes?.title ? { ...initialTitle, ...detRes.title } : initialTitle;
      setDetail(full);
      setDeeplinks(sitesRes.deeplinks);
      setRecs(recsRes.items);

      // Gather eligible sites (Anime -> anime sites only; Movie/TV -> Movies/TV sites)
      const pool: SiteEntry[] = [];
      const seen = new Set<string>();
      const cats = full.anime ? ['Anime'] : full.type === 'series' ? ['TV', 'Movies'] : ['Movies', 'TV'];
      for (const s of state.favSites) {
        if (!seen.has(s.url)) {
          seen.add(s.url);
          pool.push(s);
        }
      }
      for (const c of cats) {
        for (const s of sitesRes.rows[c] || []) {
          if (!seen.has(s.url)) {
            seen.add(s.url);
            pool.push(s);
          }
        }
      }
      setSites(pool);
      if (full.episodes.length > 0) {
        setSelectedSeason(full.episodes[0].season);
      }
    })();
  }, [initialTitle.id, initialTitle.type]);

  const orderedSites = useMemo(() => {
    const orderIdx = new Map(state.siteOrder.map((k, i) => [k, i]));
    return [...sites].sort((a, b) => {
      const fa = isFavSite(a.url) ? 1 : 0;
      const fb = isFavSite(b.url) ? 1 : 0;
      if (fa !== fb) return fb - fa;
      const oa = orderIdx.get(a.key);
      const ob = orderIdx.get(b.key);
      if (oa !== undefined && ob !== undefined) return oa - ob;
      if (oa !== undefined) return -1;
      if (ob !== undefined) return 1;
      const pa = Object.keys(state.sitePlays[a.key] || {}).length;
      const pb = Object.keys(state.sitePlays[b.key] || {}).length;
      return pb - pa;
    });
  }, [sites, state.favSites, state.siteOrder, state.sitePlays]);

  useEffect(() => {
    if (!selectedSite && orderedSites.length > 0) {
      setSelectedSite(orderedSites[0]);
    }
  }, [orderedSites]);

  const historyEntry = useMemo(() => {
    const k = normalizeTitleKey(detail.name);
    return state.history.find((h) => h.id === detail.id || normalizeTitleKey(h.title) === k);
  }, [state.history, detail.id, detail.name]);

  const seasons = useMemo(() => {
    return [...new Set(detail.episodes.map((e) => e.season))].sort((a, b) => a - b);
  }, [detail.episodes]);

  const seasonEpisodes = useMemo(() => {
    return detail.episodes.filter((e) => e.season === selectedSeason);
  }, [detail.episodes, selectedSeason]);

  const inList = isInMyList(detail.id);

  const hasDirectRule = (s: SiteEntry) => {
    try {
      const h = new URL(s.url).hostname.replace(/^www\./, '');
      const k = `~${h.replace(/\.[^.]+$/, '')}`;
      const r = deeplinks[h] || deeplinks[k];
      return Boolean(r && (r.movie || r.tv || r.episode || r.anime));
    } catch {
      return false;
    }
  };

  const moveSiteBefore = (fromKey: string, targetKey: string) => {
    const keys = orderedSites.map((s) => s.key);
    const filtered = keys.filter((k) => k !== fromKey);
    const targetIdx = filtered.indexOf(targetKey);
    if (targetIdx < 0) return;
    filtered.splice(targetIdx, 0, fromKey);
    setSiteOrder(filtered);
    setReorderMode(false);
    onToast('Ordine siti salvato');
  };

  const [movingSiteKey, setMovingSiteKey] = useState<string | null>(null);

  return (
    <div className="full-overlay">
      {/* Backdrop Hero */}
      <div style={{ position: 'relative', height: 290, background: 'var(--card)' }}>
        {(detail.background || detail.poster) && (
          <img
            src={detail.background || detail.poster}
            alt={detail.name}
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
          />
        )}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: 'linear-gradient(180deg, rgba(14,12,19,0.5) 0%, rgba(14,12,19,0.2) 40%, #0e0c13 98%)'
          }}
        />
        <button
          onClick={onClose}
          className="icon-pill"
          style={{ position: 'absolute', top: 'calc(12px + var(--safe-top))', left: 14, background: 'rgba(14,12,19,0.72)' }}
          type="button"
        >
          <ArrowLeft size={20} />
        </button>

        <div style={{ position: 'absolute', left: 14, right: 14, bottom: 12, display: 'flex', alignItems: 'flex-end', gap: 14 }}>
          {detail.poster && (
            <img
              src={detail.poster}
              alt=""
              style={{ width: 90, aspectRatio: '2/3', borderRadius: 12, objectFit: 'cover', border: '1px solid rgba(255,255,255,0.16)' }}
            />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            {detail.logo ? (
              <img src={detail.logo} alt={detail.name} style={{ maxHeight: 54, maxWidth: '85%', objectFit: 'contain', marginBottom: 6 }} />
            ) : (
              <h1 style={{ margin: '0 0 6px', fontSize: '1.35rem', fontWeight: 800, lineHeight: 1.15 }}>{detail.name}</h1>
            )}
            <div style={{ fontSize: '0.79rem', color: '#d7cfe6', display: 'flex', flexWrap: 'wrap', gap: '4px 10px' }}>
              {detail.year && <span>{detail.year}</span>}
              {detail.runtime && <span>{detail.runtime}</span>}
              {detail.rating && <span>IMDb ★ {detail.rating}</span>}
              {detail.rt && <span>🍅 {detail.rt}</span>}
              {detail.age && (
                <span style={{ border: '1px solid rgba(255,255,255,0.35)', borderRadius: 5, padding: '0 5px', fontSize: '0.72rem' }}>
                  {detail.age}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      <div style={{ padding: '12px 14px' }}>
        {detail.genres && (
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: 10 }}>{detail.genres}</div>
        )}

        {/* Primary Action Buttons */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          {historyEntry && historyEntry.pos > 10_000 && (
            <button
              className="btn-primary"
              style={{ flex: '1 1 100%' }}
              onClick={() => {
                const site =
                  orderedSites.find((s) => s.url === historyEntry.siteUrl) ||
                  selectedSite ||
                  orderedSites[0];
                if (!site) return onToast('Nessun sito disponibile');
                onWatch({
                  title: detail,
                  site,
                  startPosSec: Math.floor(historyEntry.pos / 1000)
                });
              }}
              type="button"
            >
              <Play size={16} />
              {t(lang, 'resumeOn')} {historyEntry.site} · {Math.floor(historyEntry.pos / 60000)}m
            </button>
          )}

          <button
            className="btn-primary"
            style={{ flex: 1 }}
            onClick={() => {
              const target = selectedSite || orderedSites[0];
              if (!target) return onToast('Aggiungi prima le fonti nelle Impostazioni');
              const ep = detail.type === 'series' ? seasonEpisodes[0] || detail.episodes[0] : undefined;
              onWatch({
                title: detail,
                site: target,
                season: ep?.season,
                episode: ep?.number,
                audio: detail.anime ? animeAudio : undefined
              });
            }}
            type="button"
          >
            {historyEntry ? <RotateCcw size={16} /> : <Play size={16} />}
            {selectedSite ? `${t(lang, 'watchOn')} ${selectedSite.name}` : t(lang, 'watchOn')}
          </button>

          <button
            className="btn-secondary"
            onClick={() => {
              const added = toggleMyList(detail);
              onToast(added ? 'Aggiunto a La mia lista' : 'Rimosso da La mia lista');
            }}
            type="button"
          >
            {inList ? t(lang, 'inMyList') : t(lang, 'addToMyList')}
          </button>

          {detail.trailer && (
            <button className="btn-secondary" onClick={() => setShowTrailer(true)} type="button">
              <Youtube size={16} /> {t(lang, 'trailer')}
            </button>
          )}
        </div>

        {detail.anime && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 14 }}>
            <button
              className={`chip ${animeAudio === 'sub' ? 'active' : ''}`}
              onClick={() => setAnimeAudio('sub')}
              type="button"
            >
              SUB
            </button>
            <button
              className={`chip ${animeAudio === 'dub' ? 'active' : ''}`}
              onClick={() => setAnimeAudio('dub')}
              type="button"
            >
              DUB
            </button>
          </div>
        )}

        {detail.overview && (
          <p style={{ fontSize: '0.9rem', lineHeight: 1.5, color: '#ddd6ea', margin: '0 0 16px' }}>
            {detail.overview}
          </p>
        )}

        {/* Watch On Sites */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 className="section-title">{t(lang, 'watchOn')}</h3>
          <button
            className="section-more"
            onClick={() => {
              setReorderMode((v) => !v);
              setMovingSiteKey(null);
            }}
            type="button"
          >
            <ArrowUpDown size={14} /> {reorderMode ? 'Fine' : 'Ordina'}
          </button>
        </div>

        {reorderMode && (
          <div style={{ fontSize: '0.8rem', color: 'var(--accent)', marginBottom: 8 }}>
            {movingSiteKey
              ? 'Tocca il sito prima del quale vuoi posizionarlo'
              : 'Tocca il sito da spostare'}
          </div>
        )}

        <div className="h-scroll" style={{ paddingLeft: 0, paddingRight: 0, marginBottom: 16 }}>
          {orderedSites.map((s) => {
            const active = selectedSite?.url === s.url;
            const direct = hasDirectRule(s);
            return (
              <button
                key={s.url}
                className="site-pill"
                style={{
                  borderColor: movingSiteKey === s.key ? '#ffd166' : active ? 'var(--accent)' : 'var(--line)',
                  background: active ? 'var(--accent-soft)' : 'var(--card)'
                }}
                onClick={() => {
                  if (reorderMode) {
                    if (!movingSiteKey) setMovingSiteKey(s.key);
                    else if (movingSiteKey !== s.key) moveSiteBefore(movingSiteKey, s.key);
                    return;
                  }
                  setSelectedSite(s);
                  if (detail.type === 'movie') {
                    onWatch({ title: detail, site: s });
                  }
                }}
                type="button"
              >
                <div className="site-pill-name">
                  {isFavSite(s.url) ? '♥ ' : ''}
                  {s.name}
                </div>
                <div className="site-pill-tags">{direct ? 'Link diretto · ' : ''}{s.tags || 'Web'}</div>
              </button>
            );
          })}
        </div>

        {/* Episodes for Series */}
        {detail.type === 'series' && seasons.length > 0 && (
          <div style={{ marginBottom: 20 }}>
            <h3 className="section-title" style={{ marginBottom: 10 }}>{t(lang, 'episodes')}</h3>
            <div className="chips-row" style={{ paddingLeft: 0, paddingRight: 0, marginBottom: 10 }}>
              {seasons.map((s) => (
                <button
                  key={s}
                  className={`chip ${selectedSeason === s ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedSeason(s);
                    setEpLimit(50);
                  }}
                  type="button"
                >
                  {t(lang, 'season')} {s}
                </button>
              ))}
            </div>
            <div style={{ display: 'grid', gap: 10 }}>
              {seasonEpisodes.slice(0, epLimit).map((ep) => (
                <button
                  key={`${ep.season}-${ep.number}`}
                  onClick={() => {
                    const target = selectedSite || orderedSites[0];
                    if (!target) return onToast('Seleziona un sito');
                    onWatch({
                      title: detail,
                      site: target,
                      season: ep.season,
                      episode: ep.number,
                      audio: detail.anime ? animeAudio : undefined
                    });
                  }}
                  style={{
                    display: 'flex',
                    gap: 12,
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                    borderRadius: 14,
                    padding: 10,
                    textAlign: 'left',
                    alignItems: 'center'
                  }}
                  type="button"
                >
                  {ep.thumb && (
                    <img
                      src={ep.thumb}
                      alt=""
                      loading="lazy"
                      style={{ width: 108, aspectRatio: '16/9', borderRadius: 8, objectFit: 'cover', flexShrink: 0 }}
                    />
                  )}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', marginBottom: 3 }}>
                      E{ep.number} · {ep.title || `${t(lang, 'episodes')} ${ep.number}`}
                    </div>
                    {ep.overview && (
                      <div style={{ fontSize: '0.76rem', color: 'var(--muted)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {ep.overview}
                      </div>
                    )}
                  </div>
                </button>
              ))}
              {seasonEpisodes.length > epLimit && (
                <button className="btn-secondary" onClick={() => setEpLimit((n) => n + 50)} type="button">
                  {t(lang, 'loadMore')}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Cast */}
        {(detail.people.length > 0 || detail.cast) && (
          <div style={{ marginBottom: 18 }}>
            <h3 className="section-title" style={{ marginBottom: 8 }}>Cast</h3>
            {detail.people.length > 0 ? (
              <div className="h-scroll" style={{ paddingLeft: 0 }}>
                {detail.people.map((p, idx) => (
                  <div key={`${p.name}-${idx}`} style={{ flex: '0 0 86px', textAlign: 'center' }}>
                    {p.photo ? (
                      <img src={p.photo} alt={p.name} style={{ width: 72, height: 72, borderRadius: '50%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: 72, height: 72, borderRadius: '50%', background: 'var(--card2)', margin: '0 auto', display: 'grid', placeItems: 'center' }}>
                        {p.name.slice(0, 1)}
                      </div>
                    )}
                    <div style={{ fontSize: '0.76rem', fontWeight: 600, marginTop: 4 }}>{p.name}</div>
                    {p.role && <div style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>{p.role}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: '0.84rem', color: 'var(--muted)' }}>{detail.cast}</div>
            )}
          </div>
        )}

        {/* Credits */}
        <div style={{ fontSize: '0.8rem', color: 'var(--muted)', display: 'grid', gap: 4, marginBottom: 20 }}>
          {detail.director && <div><b style={{ color: 'var(--text)' }}>Regia:</b> {detail.director}</div>}
          {detail.writer && <div><b style={{ color: 'var(--text)' }}>Sceneggiatura:</b> {detail.writer}</div>}
          {detail.country && <div><b style={{ color: 'var(--text)' }}>Paese:</b> {detail.country}</div>}
          {detail.awards && <div><b style={{ color: 'var(--text)' }}>Premi:</b> {detail.awards}</div>}
        </div>

        {/* Recommendations */}
        {recs.length > 0 && (
          <div>
            <h3 className="section-title" style={{ marginBottom: 10 }}>{t(lang, 'moreLikeThis')}</h3>
            <div className="h-scroll" style={{ paddingLeft: 0 }}>
              {recs.map((item) => (
                <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
              ))}
            </div>
          </div>
        )}
      </div>

      {showTrailer && detail.trailer && (
        <div className="sheet-backdrop" onClick={() => setShowTrailer(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div style={{ aspectRatio: '16/9', width: '100%', borderRadius: 14, overflow: 'hidden', background: '#000' }}>
              <iframe
                width="100%"
                height="100%"
                src={`https://www.youtube-nocookie.com/embed/${detail.trailer}?autoplay=1`}
                allow="autoplay; encrypted-media"
                allowFullScreen
                title="Trailer"
                style={{ border: 0 }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
