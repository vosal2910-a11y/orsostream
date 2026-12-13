import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Clapperboard, Flame, Home, Radio, Search, Settings, ShieldAlert, Trophy, Tv } from 'lucide-react';
import { api, clearClientApiCache } from './api';
import { HomeView } from './components/HomeView';
import { PosterCard } from './components/PosterCard';
import { t } from './i18n';
import { StoreProvider, useStore } from './store/appStore';
import type { PlayRequest, SiteEntry, TitleItem } from './types';

const BrowseTabView = lazy(() => import('./components/BrowseTabView').then((m) => ({ default: m.BrowseTabView })));
const IptvView = lazy(() => import('./components/IptvView').then((m) => ({ default: m.IptvView })));
const MatureView = lazy(() => import('./components/MatureView').then((m) => ({ default: m.MatureView })));
const OrsoPlayer = lazy(() => import('./components/OrsoPlayer').then((m) => ({ default: m.OrsoPlayer })));
const PlatformModal = lazy(() => import('./components/PlatformModal').then((m) => ({ default: m.PlatformModal })));
const SearchView = lazy(() => import('./components/SearchView').then((m) => ({ default: m.SearchView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
const SiteExtractorSheet = lazy(() => import('./components/SiteExtractorSheet').then((m) => ({ default: m.SiteExtractorSheet })));
const SportsView = lazy(() => import('./components/SportsView').then((m) => ({ default: m.SportsView })));
const TitleDetailView = lazy(() => import('./components/TitleDetailView').then((m) => ({ default: m.TitleDetailView })));

type TabKey = 'home' | 'movies' | 'tv' | 'sports' | 'anime' | 'iptv' | 'mature';

const AppInner: React.FC = () => {
  const { state, adultActive, setAdultSession, isFavSite, toggleFavSite, recordHistory, recordIptvHistory } = useStore();
  const lang = state.settings.uiLang;

  const [tab, setTab] = useState<TabKey>('home');
  const [refreshTick, setRefreshTick] = useState(0);
  const [toastMsg, setToastMsg] = useState('');

  // Overlays
  const [activeTitle, setActiveTitle] = useState<TitleItem | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [platformModal, setPlatformModal] = useState<{ id: string; name: string; color: string } | null>(null);
  const [moreGrid, setMoreGrid] = useState<{ heading: string; type: 'movie' | 'series'; extra: string; items: TitleItem[] } | null>(null);
  const [siteSheet, setSiteSheet] = useState<SiteEntry | null>(null);
  const [extractorState, setExtractorState] = useState<{
    site: SiteEntry;
    targetUrl: string;
    title?: TitleItem;
    season?: number;
    episode?: number;
    audio?: string;
    startPosSec?: number;
  } | null>(null);
  const [playRequest, setPlayRequest] = useState<PlayRequest | null>(null);

  // 10s logo hold to unlock 18+ for this session
  const holdTimer = useRef<number | null>(null);

  // Native app-like Back navigation (iOS swipe-back & browser/hardware Back never exits while inside views/tabs)
  const navDepth =
    (tab !== 'home' ? 1 : 0) +
    (activeTitle ? 1 : 0) +
    (showSearch ? 1 : 0) +
    (showSettings ? 1 : 0) +
    (platformModal ? 1 : 0) +
    (moreGrid ? 1 : 0) +
    (siteSheet ? 1 : 0) +
    (extractorState ? 1 : 0) +
    (playRequest ? 1 : 0);

  const pushedDepthRef = useRef(0);
  const ignoreNextPopRef = useRef(0);
  const closeTopLayerRef = useRef<() => void>(() => {});

  closeTopLayerRef.current = () => {
    if (playRequest) setPlayRequest(null);
    else if (extractorState) setExtractorState(null);
    else if (siteSheet) setSiteSheet(null);
    else if (moreGrid) setMoreGrid(null);
    else if (platformModal) setPlatformModal(null);
    else if (showSettings) setShowSettings(false);
    else if (showSearch) setShowSearch(false);
    else if (activeTitle) setActiveTitle(null);
    else if (tab !== 'home') setTab('home');
  };

  useEffect(() => {
    while (pushedDepthRef.current < navDepth) {
      pushedDepthRef.current += 1;
      window.history.pushState({ orsoNav: pushedDepthRef.current }, '');
    }
    while (pushedDepthRef.current > navDepth) {
      pushedDepthRef.current -= 1;
      ignoreNextPopRef.current += 1;
      window.history.back();
    }
  }, [navDepth]);

  useEffect(() => {
    const onPopState = () => {
      if (ignoreNextPopRef.current > 0) {
        ignoreNextPopRef.current -= 1;
        return;
      }
      if (pushedDepthRef.current > 0) {
        pushedDepthRef.current -= 1;
        closeTopLayerRef.current();
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((curr) => (curr === msg ? '' : curr)), 2600);
  };

  const startLogoHold = () => {
    holdTimer.current = window.setTimeout(() => {
      const next = !adultActive;
      setAdultSession(next);
      showToast(next ? '18+ sbloccato per questa sessione' : '18+ nascosto');
      if (!next && tab === 'mature') setTab('home');
    }, 10_000);
  };

  const endLogoHold = () => {
    if (holdTimer.current) {
      clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  const openMoreGrid = async (heading: string, type: 'movie' | 'series', extra: string) => {
    const res = await api.catalogList(type, extra, state.settings.region, state.settings.aioUrl);
    setMoreGrid({ heading, type, extra, items: res.items });
  };

  const handleOpenSite = (site: SiteEntry, customUrl?: string) => {
    const url = customUrl || site.url;
    if (!state.settings.orsoPlayer) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return;
    }
    setExtractorState({ site, targetUrl: url });
  };

  const handleWatchTitle = async (opts: {
    title: TitleItem;
    site: SiteEntry;
    season?: number;
    episode?: number;
    audio?: string;
    startPosSec?: number;
  }) => {
    const { title, site, season, episode, audio, startPosSec } = opts;
    const epTag = season && episode ? `S${season} E${episode}` : '';
    recordHistory({
      site: site.name,
      siteUrl: site.url,
      title: title.name,
      url: site.url,
      image: title.poster,
      episode: epTag,
      id: title.id,
      type: title.type,
      tmdb: title.tmdb,
      anime: title.anime
    });

    const key = title.anime && episode ? 'anime' : season && episode ? 'episode' : title.type === 'series' ? 'tv' : 'movie';
    let targetUrl = site.url;
    try {
      const res = await api.resolveSiteUrl(site.url, key, {
        tmdb: title.tmdb,
        imdb: title.id.startsWith('tt') ? title.id : '',
        season: season ? String(season) : '',
        episode: episode ? String(episode) : '',
        audio: audio || ''
      });
      if (res.url) targetUrl = res.url;
    } catch {
      // fallback to site root + search
    }

    if (!state.settings.orsoPlayer) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    setExtractorState({
      site,
      targetUrl,
      title,
      season,
      episode,
      audio,
      startPosSec
    });
  };

  return (
    <div className="app-shell">
      {/* Sticky iOS Header */}
      <header className="top-header">
        <button
          className="brand-btn"
          onTouchStart={startLogoHold}
          onTouchEnd={endLogoHold}
          onTouchCancel={endLogoHold}
          onMouseDown={startLogoHold}
          onMouseUp={endLogoHold}
          onClick={() => setTab('home')}
          type="button"
        >
          <img src="/icon.svg" alt="Orso Stream" />
          <span>Orso<b>Stream</b></span>
        </button>

        <div className="header-actions">
          <button className="icon-pill" onClick={() => setShowSearch(true)} type="button" aria-label="Search">
            <Search size={18} />
          </button>
          <button className="icon-pill" onClick={() => setShowSettings(true)} type="button" aria-label="Settings">
            <Settings size={18} />
          </button>
        </div>
      </header>

      {/* Main Active Tab */}
      <main>
        <Suspense fallback={<div style={{ padding: 20, color: 'var(--muted)' }}>…</div>}>
          {tab === 'home' && (
            <HomeView
              onOpenTitle={setActiveTitle}
              onOpenSite={handleOpenSite}
              onOpenMoreGrid={(h, tp, ex) => void openMoreGrid(h, tp, ex)}
              onOpenPlatform={(id, name, color) => setPlatformModal({ id, name, color })}
              onSwitchTab={(tKey) => setTab(tKey as TabKey)}
              onOpenSettings={() => setShowSettings(true)}
              onLongPressSite={setSiteSheet}
              onToast={showToast}
              refreshTick={refreshTick}
            />
          )}
          {tab === 'movies' && (
            <BrowseTabView
              mode="movies"
              onOpenTitle={setActiveTitle}
              onOpenPlatform={(id, name, color) => setPlatformModal({ id, name, color })}
              onOpenMoreGrid={(h, tp, ex) => void openMoreGrid(h, tp, ex)}
              onOpenSite={handleOpenSite}
              onToast={showToast}
            />
          )}
          {tab === 'tv' && (
            <BrowseTabView
              mode="tv"
              onOpenTitle={setActiveTitle}
              onOpenPlatform={(id, name, color) => setPlatformModal({ id, name, color })}
              onOpenMoreGrid={(h, tp, ex) => void openMoreGrid(h, tp, ex)}
              onOpenSite={handleOpenSite}
              onToast={showToast}
            />
          )}
          {tab === 'sports' && <SportsView onOpenSite={handleOpenSite} />}
          {tab === 'anime' && (
            <BrowseTabView
              mode="anime"
              onOpenTitle={setActiveTitle}
              onOpenPlatform={(id, name, color) => setPlatformModal({ id, name, color })}
              onOpenMoreGrid={(h, tp, ex) => void openMoreGrid(h, tp, ex)}
              onOpenSite={handleOpenSite}
              onToast={showToast}
            />
          )}
          {tab === 'iptv' && <IptvView onPlay={setPlayRequest} onToast={showToast} />}
          {tab === 'mature' && adultActive && (
            <MatureView
              onOpenSite={handleOpenSite}
              onOpenTitle={setActiveTitle}
              onPlay={setPlayRequest}
              onLock={() => {
                setAdultSession(false);
                setTab('home');
              }}
              onToast={showToast}
            />
          )}
        </Suspense>
      </main>

      {/* Native iOS Bottom Tab Bar */}
      <nav className="bottom-tabs">
        <button className={`tab-btn ${tab === 'home' ? 'active' : ''}`} onClick={() => setTab('home')} type="button">
          <Home size={20} />
          <span>{t(lang, 'home')}</span>
        </button>
        <button className={`tab-btn ${tab === 'movies' ? 'active' : ''}`} onClick={() => setTab('movies')} type="button">
          <Clapperboard size={20} />
          <span>{t(lang, 'movies')}</span>
        </button>
        <button className={`tab-btn ${tab === 'tv' ? 'active' : ''}`} onClick={() => setTab('tv')} type="button">
          <Tv size={20} />
          <span>{t(lang, 'tv')}</span>
        </button>
        <button className={`tab-btn ${tab === 'sports' ? 'active' : ''}`} onClick={() => setTab('sports')} type="button">
          <Trophy size={20} />
          <span>{t(lang, 'sports')}</span>
        </button>
        <button className={`tab-btn ${tab === 'anime' ? 'active' : ''}`} onClick={() => setTab('anime')} type="button">
          <Flame size={20} />
          <span>{t(lang, 'anime')}</span>
        </button>
        <button className={`tab-btn ${tab === 'iptv' ? 'active' : ''}`} onClick={() => setTab('iptv')} type="button">
          <Radio size={20} />
          <span>{t(lang, 'iptv')}</span>
        </button>
        {adultActive && (
          <button className={`tab-btn ${tab === 'mature' ? 'active' : ''}`} onClick={() => setTab('mature')} type="button">
            <ShieldAlert size={20} />
            <span>18+</span>
          </button>
        )}
      </nav>

      {/* Lazy Overlays */}
      <Suspense fallback={null}>
        {activeTitle && (
          <TitleDetailView
            initialTitle={activeTitle}
            onClose={() => setActiveTitle(null)}
            onOpenTitle={setActiveTitle}
            onWatch={(opts) => void handleWatchTitle(opts)}
            onToast={showToast}
          />
        )}

        {showSearch && (
          <SearchView
            onClose={() => setShowSearch(false)}
            onOpenTitle={(title) => {
              setShowSearch(false);
              setActiveTitle(title);
            }}
            onOpenSite={(site) => {
              setShowSearch(false);
              handleOpenSite(site);
            }}
            onPlay={(req) => {
              setShowSearch(false);
              setPlayRequest(req);
            }}
            onToast={showToast}
          />
        )}

        {showSettings && (
          <SettingsView
            onClose={() => setShowSettings(false)}
            onToast={showToast}
            onDataChanged={() => {
              clearClientApiCache();
              setRefreshTick((n) => n + 1);
            }}
          />
        )}

        {platformModal && (
          <PlatformModal
            platformId={platformModal.id}
            platformName={platformModal.name}
            color={platformModal.color}
            onClose={() => setPlatformModal(null)}
            onOpenTitle={(title) => {
              setPlatformModal(null);
              setActiveTitle(title);
            }}
          />
        )}
      </Suspense>

      {/* More Grid Modal */}
      {moreGrid && (
        <div className="full-overlay">
          <div style={{ padding: 'calc(12px + var(--safe-top)) 14px 10px', display: 'flex', alignItems: 'center', gap: 12 }}>
            <button className="btn-secondary" onClick={() => setMoreGrid(null)} type="button">← Indietro</button>
            <h2 style={{ margin: 0 }}>{moreGrid.heading}</h2>
          </div>
          <div className="poster-grid">
            {moreGrid.items.map((item) => (
              <PosterCard
                key={item.id}
                title={item}
                onPress={() => {
                  setMoreGrid(null);
                  setActiveTitle(item);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {/* Site Long-Press Action Sheet (Favorites & Mirrors) */}
      {siteSheet && (
        <div className="sheet-backdrop" onClick={() => setSiteSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3 style={{ margin: '0 0 12px' }}>{siteSheet.name}</h3>
            <div style={{ display: 'grid', gap: 8 }}>
              <button
                className="btn-primary"
                onClick={() => {
                  const s = siteSheet;
                  setSiteSheet(null);
                  handleOpenSite(s);
                }}
                type="button"
              >
                Apri {siteSheet.name}
              </button>
              <button
                className="btn-secondary"
                onClick={() => {
                  const added = toggleFavSite(siteSheet);
                  showToast(added ? 'Aggiunto ai Preferiti' : 'Rimosso dai Preferiti');
                  setSiteSheet(null);
                }}
                type="button"
              >
                {isFavSite(siteSheet.url) ? '♡ Rimuovi dai preferiti' : '♥ Aggiungi ai preferiti'}
              </button>
              {siteSheet.mirrors.map((m) => (
                <button
                  key={m}
                  className="btn-secondary"
                  onClick={() => {
                    const s = siteSheet;
                    setSiteSheet(null);
                    handleOpenSite(s, m);
                  }}
                  type="button"
                >
                  Mirror: {m.replace(/^https?:\/\//, '')}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <Suspense fallback={null}>
        {extractorState && (
          <SiteExtractorSheet
            siteName={extractorState.site.name}
            targetUrl={extractorState.targetUrl}
            titleName={extractorState.title?.name}
            poster={extractorState.title?.poster}
            imdb={extractorState.title?.id}
            tmdb={extractorState.title?.tmdb}
            mediaType={extractorState.title?.type}
            episodes={extractorState.title?.episodes}
            query={extractorState.targetUrl === extractorState.site.url ? extractorState.title?.name : undefined}
            season={extractorState.season}
            episode={extractorState.episode}
            audio={extractorState.audio}
            onSelectEpisode={(s, e) => {
              const cur = extractorState;
              if (cur.title) {
                void handleWatchTitle({
                  title: cur.title,
                  site: cur.site,
                  season: s,
                  episode: e,
                  audio: cur.audio
                });
              }
            }}
            onToast={showToast}
            onClose={() => setExtractorState(null)}
            onStreamFound={(ext) => {
              const cur = extractorState;
              setExtractorState(null);
              if (!ext.bestStream) return;
              setPlayRequest({
                streamUrl: ext.bestStream.proxiedUrl,
                directUrl: ext.bestStream.url,
                title: cur.title?.name || cur.site.name,
                poster: cur.title?.poster,
                imdb: cur.title?.id,
                tmdb: cur.title?.tmdb,
                mediaType: cur.title?.type,
                anime: cur.title?.anime,
                season: cur.season,
                episode: cur.episode,
                episodes: cur.title?.episodes,
                siteName: cur.site.name,
                siteUrl: cur.site.url,
                pageUrl: cur.targetUrl,
                extractionId: ext.id,
                startPosSec: cur.startPosSec
              });
            }}
            onManualPlay={(streamUrl) => {
              const cur = extractorState;
              setExtractorState(null);
              setPlayRequest({
                streamUrl,
                title: cur.title?.name || cur.site.name,
                poster: cur.title?.poster,
                imdb: cur.title?.id,
                tmdb: cur.title?.tmdb,
                mediaType: cur.title?.type,
                anime: cur.title?.anime,
                season: cur.season,
                episode: cur.episode,
                episodes: cur.title?.episodes,
                siteName: cur.site.name,
                siteUrl: cur.site.url,
                pageUrl: cur.targetUrl,
                startPosSec: cur.startPosSec
              });
            }}
          />
        )}

        {playRequest && (
          <OrsoPlayer
            request={playRequest}
            onClose={() => setPlayRequest(null)}
            onSelectEpisode={(s, e) => {
              const prev = playRequest;
              setPlayRequest(null);
              if (activeTitle && prev.siteUrl) {
                void handleWatchTitle({
                  title: activeTitle,
                  site: { name: prev.siteName || '', url: prev.siteUrl, mirrors: [], tagList: [], tags: '', group: '', pick: false, index: false, adult: false, key: '' },
                  season: s,
                  episode: e
                });
              }
            }}
            onSelectChannel={async (idx) => {
              const ch = playRequest.channels?.[idx];
              if (!ch) return;
              recordIptvHistory(ch);
              const res = await api.iptvResolve(ch.url, ch.ua, ch.ref);
              setPlayRequest({
                ...playRequest,
                streamUrl: res.proxiedUrl,
                directUrl: res.directUrl,
                title: ch.name,
                subtitle: ch.group || ch.source,
                poster: ch.logo
              });
            }}
            onSwitchToSite={() => {
              const url = playRequest.pageUrl;
              setPlayRequest(null);
              if (url) window.open(url, '_blank', 'noopener,noreferrer');
            }}
            onToast={showToast}
          />
        )}
      </Suspense>

      {toastMsg && <div className="toast-pill">{toastMsg}</div>}
    </div>
  );
};

export const App: React.FC = () => (
  <StoreProvider>
    <AppInner />
  </StoreProvider>
);
