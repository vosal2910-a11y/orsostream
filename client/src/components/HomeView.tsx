import React, { useEffect, useState } from 'react';
import { ChevronRight, Plus, Sparkles } from 'lucide-react';
import { api, type SourceItem, type UpstreamStatus } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { HistoryEntry, SiteEntry, TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface HomeViewProps {
  onOpenTitle: (title: TitleItem) => void;
  onOpenSite: (site: SiteEntry, customUrl?: string) => void;
  onOpenMoreGrid: (heading: string, type: 'movie' | 'series', extra: string) => void;
  onOpenPlatform: (platformId: string, name: string, color: string) => void;
  onSwitchTab: (tab: string) => void;
  onOpenSettings: () => void;
  onLongPressSite: (site: SiteEntry) => void;
  onToast: (msg: string) => void;
  refreshTick: number;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onOpenTitle,
  onOpenSite,
  onOpenMoreGrid,
  onOpenPlatform,
  onSwitchTab,
  onOpenSettings,
  onLongPressSite,
  onToast,
  refreshTick
}) => {
  const { state, toggleMyList, addCustomSite, removeHistoryEntry } = useStore();
  const lang = state.settings.uiLang;

  const [sources, setSources] = useState<SourceItem[]>([]);
  const [siteRows, setSiteRows] = useState<Record<string, SiteEntry[]>>({});
  const [siteLangs, setSiteLangs] = useState<Record<string, SiteEntry[]>>({});
  const [services, setServices] = useState<Array<{ id: string; name: string; color: string }>>([]);
  const [aioRows, setAioRows] = useState<Array<{ type: string; id: string; name: string }>>([]);
  const [aioData, setAioData] = useState<Record<string, TitleItem[]>>({});
  const [newMovies, setNewMovies] = useState<TitleItem[]>([]);
  const [newSeries, setNewSeries] = useState<TitleItem[]>([]);
  const [newAnime, setNewAnime] = useState<TitleItem[]>([]);
  const [kidsNew, setKidsNew] = useState<TitleItem[]>([]);
  const [studios, setStudios] = useState<Array<{ id: string; name: string; color: string }>>([]);
  const [upstream, setUpstream] = useState<UpstreamStatus | null>(null);
  const [activating, setActivating] = useState(false);
  const [showAddSite, setShowAddSite] = useState(false);
  const [customSiteInput, setCustomSiteInput] = useState('');
  const [heroIdx, setHeroIdx] = useState(0);

  const loadAll = async () => {
    try {
      const [srcRes, sitesRes, metaRes, upRes] = await Promise.all([
        api.sources(),
        api.sites(),
        api.catalogMeta(state.settings.region, state.settings.aioUrl),
        api.upstreamStatus()
      ]);
      setSources(srcRes.sources);
      setSiteRows(sitesRes.rows);
      setSiteLangs(sitesRes.languages);
      setServices(metaRes.services);
      setAioRows(metaRes.aioRows);
      setUpstream(upRes);

      const hasLocal = metaRes.languages.length > 0;
      const movieExtra = hasLocal ? `local=${state.settings.region}` : 'genre=New';
      const tvExtra = hasLocal ? `local=${state.settings.region}` : 'genre=New';

      const [m, tv, an, kd, st] = await Promise.all([
        api.catalogList('movie', movieExtra, state.settings.region, state.settings.aioUrl),
        api.catalogList('series', tvExtra, state.settings.region, state.settings.aioUrl),
        api.catalogList('series', 'anime=new', state.settings.region, state.settings.aioUrl),
        api.catalogList('movie', 'kids=new', state.settings.region, state.settings.aioUrl),
        api.brands('studios')
      ]);
      setNewMovies(m.items);
      setNewSeries(tv.items);
      setNewAnime(an.items);
      setKidsNew(kd.items);
      setStudios(st.brands.map((b) => ({ id: b.id, name: b.name, color: b.color })));

      for (const r of metaRes.aioRows.slice(0, 6)) {
        const res = await api.catalogList(
          r.type === 'series' ? 'series' : 'movie',
          `aio=${r.type}/${r.id}`,
          state.settings.region,
          state.settings.aioUrl
        );
        setAioData((prev) => ({ ...prev, [`${r.type}/${r.id}`]: res.items }));
      }
    } catch {
      // handled gracefully
    }
  };

  useEffect(() => {
    void loadAll();
  }, [state.settings.region, state.settings.aioUrl, refreshTick]);

  // Rotate hero item every 9 seconds
  useEffect(() => {
    if (newMovies.length < 2) return;
    const id = window.setInterval(() => setHeroIdx((i) => (i + 1) % Math.min(8, newMovies.length)), 9000);
    return () => clearInterval(id);
  }, [newMovies.length]);

  const handleActivateDefaultSources = async () => {
    setActivating(true);
    try {
      const res = await api.addIndex('https://raw.githubusercontent.com/AnantPlay/index/main/index.json', true);
      onToast(`Attivate ${res.addedCount} fonti AnantPlay`);
      await loadAll();
    } catch (e) {
      onToast((e as Error).message);
    } finally {
      setActivating(false);
    }
  };

  const heroItem = newMovies[heroIdx] || newSeries[0];

  const handleHistoryTap = (h: HistoryEntry) => {
    if (h.id && h.type) {
      onOpenTitle({
        id: h.id,
        tmdb: h.tmdb,
        type: h.type,
        name: h.title,
        year: '',
        rating: '',
        poster: h.image,
        background: '',
        overview: '',
        runtime: '',
        genres: '',
        cast: '',
        director: '',
        writer: '',
        country: '',
        awards: '',
        status: '',
        trailer: '',
        logo: '',
        age: '',
        rt: '',
        people: [],
        released: '',
        anime: h.anime,
        tags: '',
        episodes: []
      });
    } else if (h.siteUrl) {
      onOpenSite({ name: h.site, url: h.siteUrl, mirrors: [], tagList: [], tags: '', group: '', pick: false, index: false, adult: false, key: '' }, h.url);
    }
  };

  return (
    <div>
      {sources.length === 0 && (
        <div className="notice-card">
          <div style={{ fontWeight: 800, fontSize: '1.05rem', marginBottom: 6 }}>{t(lang, 'addSourcesTitle')}</div>
          <div style={{ fontSize: '0.86rem', color: 'var(--muted)', marginBottom: 14, lineHeight: 1.45 }}>
            {t(lang, 'addSourcesDesc')}
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn-primary" onClick={handleActivateDefaultSources} disabled={activating} type="button">
              <Sparkles size={16} />
              {activating ? 'Sincronizzazione…' : t(lang, 'activateSources')}
            </button>
            <button className="btn-secondary" onClick={onOpenSettings} type="button">
              {t(lang, 'sources')}
            </button>
          </div>
        </div>
      )}

      {upstream?.hasNewUpstreamRelease && (
        <div className="notice-card" style={{ padding: '12px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                Nuovo rilascio AnantPlay {upstream.latestUpstreamTag}
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
                Scripts & fonti sincronizzati automaticamente
              </div>
            </div>
            <button className="btn-secondary" style={{ padding: '7px 12px', fontSize: '0.8rem' }} onClick={onOpenSettings} type="button">
              Dettagli
            </button>
          </div>
        </div>
      )}

      {heroItem && (
        <div className="hero-banner" onClick={() => onOpenTitle(heroItem)}>
          <img
            src={heroItem.background || heroItem.poster}
            alt={heroItem.name}
          />
          <div className="hero-grad">
            <h2 className="hero-title">{heroItem.name}</h2>
            <div className="hero-meta">
              {[heroItem.year, heroItem.rating ? `★ ${heroItem.rating}` : '', heroItem.genres].filter(Boolean).join(' · ')}
            </div>
          </div>
        </div>
      )}

      {state.history.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'continueWatching')}</h3>
          </div>
          <div className="h-scroll">
            {state.history.map((h) => {
              const pct = h.dur > 0 && h.pos > 0 ? Math.round((h.pos / h.dur) * 100) : 0;
              const cardTitle: TitleItem = {
                id: h.id || h.title,
                tmdb: h.tmdb,
                type: h.type || 'movie',
                name: h.title,
                year: h.episode || h.site,
                rating: '',
                poster: h.image,
                background: '',
                overview: '',
                runtime: '',
                genres: '',
                cast: '',
                director: '',
                writer: '',
                country: '',
                awards: '',
                status: '',
                trailer: '',
                logo: '',
                age: '',
                rt: '',
                people: [],
                released: '',
                anime: h.anime,
                tags: '',
                episodes: []
              };
              return (
                <PosterCard
                  key={`${h.title}-${h.site}`}
                  title={cardTitle}
                  progressPct={pct}
                  subtitle={[h.episode, h.site].filter(Boolean).join(' · ')}
                  onPress={() => handleHistoryTap(h)}
                  onLongPress={() => {
                    removeHistoryEntry(h.title);
                    onToast(`Rimosso ${h.title}`);
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h3 className="section-title">♥ {t(lang, 'favorites')}</h3>
        </div>
        <div className="h-scroll">
          {state.favSites.map((s) => (
            <button
              key={s.url}
              className="site-pill"
              onClick={() => onOpenSite(s)}
              onContextMenu={(e) => {
                e.preventDefault();
                onLongPressSite(s);
              }}
              type="button"
            >
              <div className="site-pill-name">{s.name}</div>
              <div className="site-pill-tags">{s.tags || s.url.replace(/^https?:\/\//, '')}</div>
            </button>
          ))}
          <button
            className="site-pill"
            style={{ borderStyle: 'dashed', borderColor: 'var(--accent)', justifyContent: 'center', alignItems: 'center' }}
            onClick={() => setShowAddSite(true)}
            type="button"
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent)', fontWeight: 700, fontSize: '0.88rem' }}>
              <Plus size={16} />
              {t(lang, 'addSite')}
            </div>
          </button>
        </div>
      </section>

      {state.myList.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'myList')}</h3>
          </div>
          <div className="h-scroll">
            {state.myList.map((item) => (
              <PosterCard
                key={item.id}
                title={item}
                onPress={() => onOpenTitle(item)}
                onLongPress={() => {
                  const added = toggleMyList(item);
                  onToast(added ? 'Aggiunto a La mia lista' : 'Rimosso da La mia lista');
                }}
              />
            ))}
          </div>
        </section>
      )}

      {newMovies.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'newReleases')} · {t(lang, 'movies')}</h3>
            <button className="section-more" onClick={() => onSwitchTab('movies')} type="button">
              {t(lang, 'more')} <ChevronRight size={15} />
            </button>
          </div>
          <div className="h-scroll">
            {newMovies.slice(0, 15).map((item) => (
              <PosterCard
                key={item.id}
                title={item}
                onPress={() => onOpenTitle(item)}
                onLongPress={() => {
                  const added = toggleMyList(item);
                  onToast(added ? 'Aggiunto a La mia lista' : 'Rimosso da La mia lista');
                }}
              />
            ))}
          </div>
        </section>
      )}

      {newSeries.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'newReleases')} · {t(lang, 'tv')}</h3>
            <button className="section-more" onClick={() => onSwitchTab('tv')} type="button">
              {t(lang, 'more')} <ChevronRight size={15} />
            </button>
          </div>
          <div className="h-scroll">
            {newSeries.slice(0, 15).map((item) => (
              <PosterCard
                key={item.id}
                title={item}
                onPress={() => onOpenTitle(item)}
                onLongPress={() => {
                  const added = toggleMyList(item);
                  onToast(added ? 'Aggiunto a La mia lista' : 'Rimosso da La mia lista');
                }}
              />
            ))}
          </div>
        </section>
      )}

      {newAnime.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'anime')}</h3>
            <button className="section-more" onClick={() => onSwitchTab('anime')} type="button">
              {t(lang, 'more')} <ChevronRight size={15} />
            </button>
          </div>
          <div className="h-scroll">
            {newAnime.slice(0, 15).map((item) => (
              <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
            ))}
          </div>
        </section>
      )}

      {kidsNew.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'kids')}</h3>
            <button className="section-more" onClick={() => onOpenMoreGrid(t(lang, 'kids'), 'movie', 'kids=new')} type="button">
              {t(lang, 'more')} <ChevronRight size={15} />
            </button>
          </div>
          <div className="h-scroll">
            {kidsNew.slice(0, 15).map((item) => (
              <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
            ))}
          </div>
        </section>
      )}

      {services.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'platforms')}</h3>
          </div>
          <div className="h-scroll">
            {services.map((s) => (
              <button
                key={s.id}
                className="chip"
                style={{ borderColor: s.color, color: s.color, background: 'rgba(30,24,40,0.9)' }}
                onClick={() => onOpenPlatform(s.id, s.name, s.color)}
                type="button"
              >
                {s.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {studios.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'studios')}</h3>
          </div>
          <div className="h-scroll">
            {studios.map((b) => (
              <button
                key={b.id}
                className="chip"
                style={{ borderColor: b.color, color: '#fff' }}
                onClick={() => onOpenMoreGrid(b.name, 'movie', `brand=${b.id}/movie`)}
                type="button"
              >
                {b.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {aioRows.map((r) => {
        const list = aioData[`${r.type}/${r.id}`] || [];
        if (list.length === 0) return null;
        return (
          <section key={`${r.type}-${r.id}`} className="section">
            <div className="section-head">
              <h3 className="section-title">{r.name}</h3>
              <button
                className="section-more"
                onClick={() => onOpenMoreGrid(r.name, r.type === 'series' ? 'series' : 'movie', `aio=${r.type}/${r.id}`)}
                type="button"
              >
                {t(lang, 'more')} <ChevronRight size={15} />
              </button>
            </div>
            <div className="h-scroll">
              {list.slice(0, 15).map((item) => (
                <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
              ))}
            </div>
          </section>
        );
      })}

      {Object.entries(siteRows)
        .filter(([cat]) => cat !== 'Adult')
        .map(([cat, list]) => (
          <section key={cat} className="section">
            <div className="section-head">
              <h3 className="section-title">{cat}</h3>
            </div>
            <div className="h-scroll">
              {list.slice(0, 18).map((s) => (
                <button
                  key={s.url}
                  className="site-pill"
                  onClick={() => onOpenSite(s)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onLongPressSite(s);
                  }}
                  type="button"
                >
                  <div className="site-pill-name">{s.name}</div>
                  <div className="site-pill-tags">{s.tags || s.group || 'Streaming'}</div>
                </button>
              ))}
            </div>
          </section>
        ))}

      {Object.entries(siteLangs).map(([lng, list]) => (
        <section key={lng} className="section">
          <div className="section-head">
            <h3 className="section-title">{lng} Sites</h3>
          </div>
          <div className="h-scroll">
            {list.slice(0, 15).map((s) => (
              <button
                key={s.url}
                className="site-pill"
                onClick={() => onOpenSite(s)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onLongPressSite(s);
                }}
                type="button"
              >
                <div className="site-pill-name">{s.name}</div>
                <div className="site-pill-tags">{s.tags || lng}</div>
              </button>
            ))}
          </div>
        </section>
      ))}

      {showAddSite && (
        <div className="sheet-backdrop" onClick={() => setShowAddSite(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3 style={{ margin: '0 0 8px' }}>{t(lang, 'addSite')}</h3>
            <p style={{ margin: '0 0 14px', fontSize: '0.86rem', color: 'var(--muted)' }}>
              Inserisci il dominio o l'URL di qualsiasi sito streaming (es. example.com).
            </p>
            <input
              className="ios-input"
              placeholder="https://example.com"
              value={customSiteInput}
              onChange={(e) => setCustomSiteInput(e.target.value)}
              autoFocus
            />
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <button
                className="btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  if (customSiteInput.trim()) {
                    addCustomSite(customSiteInput.trim());
                    setCustomSiteInput('');
                    setShowAddSite(false);
                    onToast('Sito aggiunto ai preferiti');
                  }
                }}
                type="button"
              >
                Aggiungi
              </button>
              <button className="btn-secondary" onClick={() => setShowAddSite(false)} type="button">
                Annulla
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
