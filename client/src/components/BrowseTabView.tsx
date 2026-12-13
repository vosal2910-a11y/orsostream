import React, { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { SiteEntry, TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface BrowseTabViewProps {
  mode: 'movies' | 'tv' | 'anime';
  onOpenTitle: (title: TitleItem) => void;
  onOpenPlatform: (id: string, name: string, color: string) => void;
  onOpenMoreGrid: (heading: string, type: 'movie' | 'series', extra: string) => void;
  onOpenSite: (site: SiteEntry) => void;
  onToast: (msg: string) => void;
}

export const BrowseTabView: React.FC<BrowseTabViewProps> = ({
  mode,
  onOpenTitle,
  onOpenPlatform,
  onOpenMoreGrid,
  onOpenSite,
  onToast
}) => {
  const { state, toggleMyList } = useStore();
  const lang = state.settings.uiLang;
  const mediaType = mode === 'movies' ? 'movie' : 'series';

  const [languages, setLanguages] = useState<string[]>([]);
  const [genres, setGenres] = useState<string[]>([]);
  const [services, setServices] = useState<Array<{ id: string; name: string; color: string }>>([]);
  const [selectedLang, setSelectedLang] = useState<string>('');
  const [selectedGenre, setSelectedGenre] = useState<string>('All');
  const [loading, setLoading] = useState(true);

  // Rows
  const [newRow, setNewRow] = useState<TitleItem[]>([]);
  const [popRow, setPopRow] = useState<TitleItem[]>([]);
  const [topRow, setTopRow] = useState<TitleItem[]>([]);
  const [classicRow, setClassicRow] = useState<TitleItem[]>([]);
  const [gridItems, setGridItems] = useState<TitleItem[]>([]);
  const [skip, setSkip] = useState(0);
  const [animeSites, setAnimeSites] = useState<SiteEntry[]>([]);

  useEffect(() => {
    void (async () => {
      const [meta, sites] = await Promise.all([
        api.catalogMeta(state.settings.region, state.settings.aioUrl),
        api.sites()
      ]);
      setLanguages(meta.languages);
      setGenres(meta.genres);
      setServices(meta.services);
      setAnimeSites(sites.rows.Anime || []);
      if (mode !== 'anime' && meta.languages.length > 0) {
        setSelectedLang(meta.languages[0]);
      } else {
        setSelectedLang('');
      }
      setSelectedGenre('All');
    })();
  }, [mode, state.settings.region, state.settings.aioUrl]);

  useEffect(() => {
    void loadContent(0, true);
  }, [mode, selectedLang, selectedGenre]);

  const loadContent = async (nextSkip: number, reset: boolean) => {
    setLoading(true);
    try {
      if (mode === 'anime') {
        if (reset) {
          const [n, tr, top, cl, pop] = await Promise.all([
            api.catalogList('series', 'anime=new', state.settings.region, state.settings.aioUrl),
            api.catalogList('series', 'anime=trending', state.settings.region, state.settings.aioUrl),
            api.catalogList('series', 'anime=top', state.settings.region, state.settings.aioUrl),
            api.catalogList('series', 'anime=classic', state.settings.region, state.settings.aioUrl),
            api.catalogList('series', 'genre=anime-popular', state.settings.region, state.settings.aioUrl)
          ]);
          setNewRow(n.items);
          setPopRow(tr.items);
          setTopRow(top.items);
          setClassicRow(cl.items);
          setGridItems(pop.items);
        } else {
          const more = await api.catalogList('series', `genre=anime-popular&skip=${nextSkip}`, state.settings.region, state.settings.aioUrl);
          setGridItems((prev) => [...prev, ...more.items]);
        }
        setSkip(nextSkip);
        return;
      }

      if (reset) {
        if (selectedLang) {
          const [n, p] = await Promise.all([
            api.catalogList(mediaType, `rank=new:${selectedLang}`, state.settings.region, state.settings.aioUrl),
            api.catalogList(mediaType, `rank=popular:${selectedLang}`, state.settings.region, state.settings.aioUrl)
          ]);
          const filterByGenre = (list: TitleItem[]) =>
            selectedGenre === 'All'
              ? list
              : list.filter((x) => x.genres.toLowerCase().includes(selectedGenre.toLowerCase()));
          const nf = filterByGenre(n.items);
          const pf = filterByGenre(p.items);
          setNewRow(nf);
          setPopRow(pf);
          setTopRow([]);
          setClassicRow([]);
          const full = await api.catalogList(mediaType, `genre=lang:${selectedLang}`, state.settings.region, state.settings.aioUrl);
          setGridItems(filterByGenre(full.items));
        } else {
          const extra = selectedGenre === 'All' ? '' : `genre=${selectedGenre}`;
          const [n, full] = await Promise.all([
            api.catalogList(mediaType, 'genre=New', state.settings.region, state.settings.aioUrl),
            api.catalogList(mediaType, extra, state.settings.region, state.settings.aioUrl)
          ]);
          setNewRow(
            selectedGenre === 'All' || selectedGenre === 'New'
              ? n.items
              : n.items.filter((x) => x.genres.toLowerCase().includes(selectedGenre.toLowerCase()))
          );
          setPopRow([]);
          setTopRow([]);
          setClassicRow([]);
          setGridItems(full.items);
        }
      } else {
        const extraBase = selectedLang
          ? `genre=lang:${selectedLang}`
          : selectedGenre === 'All'
            ? ''
            : `genre=${selectedGenre}`;
        const extra = `${extraBase}${extraBase ? '&' : ''}skip=${nextSkip}`;
        const res = await api.catalogList(mediaType, extra, state.settings.region, state.settings.aioUrl);
        setGridItems((prev) => [...prev, ...res.items]);
      }
      setSkip(nextSkip);
    } finally {
      setLoading(false);
    }
  };

  const renderRow = (title: string, items: TitleItem[], extra?: string) => {
    if (items.length === 0) return null;
    return (
      <section className="section">
        <div className="section-head">
          <h3 className="section-title">{title}</h3>
          {extra && (
            <button className="section-more" onClick={() => onOpenMoreGrid(title, mediaType, extra)} type="button">
              {t(lang, 'more')} <ChevronRight size={15} />
            </button>
          )}
        </div>
        <div className="h-scroll">
          {items.slice(0, 15).map((item) => (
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
    );
  };

  return (
    <div>
      {mode !== 'anime' && services.length > 0 && (
        <div className="chips-row" style={{ paddingTop: 10 }}>
          {services.map((s) => (
            <button
              key={s.id}
              className="chip"
              style={{ borderColor: s.color, color: s.color }}
              onClick={() => onOpenPlatform(s.id, s.name, s.color)}
              type="button"
            >
              {s.name}
            </button>
          ))}
        </div>
      )}

      {mode !== 'anime' && languages.length > 0 && (
        <div className="chips-row">
          <button
            className={`chip ${selectedLang === '' ? 'active' : ''}`}
            onClick={() => setSelectedLang('')}
            type="button"
          >
            {t(lang, 'all')}
          </button>
          {languages.map((l) => (
            <button
              key={l}
              className={`chip ${selectedLang === l ? 'active' : ''}`}
              onClick={() => setSelectedLang(l)}
              type="button"
            >
              {l}
            </button>
          ))}
        </div>
      )}

      {mode !== 'anime' && (
        <div className="chips-row">
          <button
            className={`chip ${selectedGenre === 'All' ? 'active' : ''}`}
            onClick={() => setSelectedGenre('All')}
            type="button"
          >
            {t(lang, 'all')}
          </button>
          {!selectedLang && (
            <button
              className={`chip ${selectedGenre === 'New' ? 'active' : ''}`}
              onClick={() => setSelectedGenre('New')}
              type="button"
            >
              {t(lang, 'newReleases')}
            </button>
          )}
          {genres.map((g) => (
            <button
              key={g}
              className={`chip ${selectedGenre === g ? 'active' : ''}`}
              onClick={() => setSelectedGenre(g)}
              type="button"
            >
              {g}
            </button>
          ))}
        </div>
      )}

      {mode === 'anime' && animeSites.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">Anime Sites</h3>
          </div>
          <div className="h-scroll">
            {animeSites.map((s) => (
              <button key={s.url} className="site-pill" onClick={() => onOpenSite(s)} type="button">
                <div className="site-pill-name">{s.name}</div>
                <div className="site-pill-tags">{s.tags || 'Anime'}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {renderRow(t(lang, 'newReleases'), newRow, mode === 'anime' ? 'anime=new' : undefined)}
      {renderRow(mode === 'anime' ? 'Trending' : t(lang, 'popular'), popRow, mode === 'anime' ? 'anime=trending' : undefined)}
      {renderRow(t(lang, 'topRated'), topRow, mode === 'anime' ? 'anime=top' : undefined)}
      {renderRow(t(lang, 'classics'), classicRow, mode === 'anime' ? 'anime=classic' : undefined)}

      <section className="section">
        <div className="section-head">
          <h3 className="section-title">{mode === 'anime' ? t(lang, 'popular') : t(lang, 'all')}</h3>
        </div>
        {loading && gridItems.length === 0 ? (
          <div className="poster-grid">
            {Array.from({ length: 9 }).map((_, idx) => (
              <div key={idx} className="poster-wrap skeleton" />
            ))}
          </div>
        ) : (
          <div className="poster-grid">
            {gridItems.map((item) => (
              <PosterCard
                key={`${item.id}-${item.name}`}
                title={item}
                onPress={() => onOpenTitle(item)}
                onLongPress={() => {
                  const added = toggleMyList(item);
                  onToast(added ? 'Aggiunto a La mia lista' : 'Rimosso da La mia lista');
                }}
              />
            ))}
          </div>
        )}

        {gridItems.length >= 18 && selectedGenre !== 'New' && (
          <div style={{ padding: '0 14px 20px', display: 'flex', justifyContent: 'center' }}>
            <button
              className="btn-secondary"
              style={{ width: '100%' }}
              onClick={() => void loadContent(skip + 20, false)}
              disabled={loading}
              type="button"
            >
              {loading ? 'Caricamento…' : t(lang, 'loadMore')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
};
