import React, { createContext, useContext, useEffect, useState } from 'react';
import { detectUiLang } from '../i18n';
import type { AppSettings, ChannelItem, HistoryEntry, IptvPin, SiteEntry, TitleItem } from '../types';

const STORAGE_KEY = 'orso_stream_state_v1';

interface PersistedState {
  settings: AppSettings;
  history: HistoryEntry[];
  iptvHistory: ChannelItem[];
  myList: TitleItem[];
  favSites: SiteEntry[];
  favChannels: string[]; // channel URLs
  sitePlays: Record<string, Record<string, number>>; // siteKey -> { titleKey: 1 }
  siteOrder: string[]; // custom site keys order
  siteAudioPref: Record<string, string>; // siteKey -> "Sub" | "Dub" | ...
  iptvPins: IptvPin[];
  recentSearches: string[];
  adultCustomSites: SiteEntry[];
}

function defaultRegion(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  if (tz.startsWith('Europe/Rome')) return 'IT';
  const lang = navigator.language || 'en-US';
  const parts = lang.split('-');
  return (parts[1] || 'US').toUpperCase();
}

const DEFAULT_SETTINGS: AppSettings = {
  region: defaultRegion(),
  uiLang: detectUiLang(),
  aioUrl: '',
  orsoPlayer: true,
  highestQuality: 0,
  swipeGestures: true,
  autoSkipIntro: false,
  volumeBoost: 0,
  dialogBoost: 0,
  subLang: detectUiLang() === 'it' ? 'ita' : 'eng',
  subSize: 18,
  subPos: 10,
  subColor: '#FFFFFF',
  subBg: true,
  subAddonUrl: '',
  subdlKey: '',
  adBlock: true,
  lightPages: true,
  loadingCats: false,
  hideOfflineIptv: true,
  adultPerm: false,
  simklToken: '',
  punchPlayToken: '',
  malToken: '',
  anilistToken: ''
};

const INITIAL_STATE: PersistedState = {
  settings: DEFAULT_SETTINGS,
  history: [],
  iptvHistory: [],
  myList: [],
  favSites: [],
  favChannels: [],
  sitePlays: {},
  siteOrder: [],
  siteAudioPref: {},
  iptvPins: [],
  recentSearches: [],
  adultCustomSites: []
};

function loadState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_STATE;
    const parsed = JSON.parse(raw);
    return {
      ...INITIAL_STATE,
      ...parsed,
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
    };
  } catch {
    return INITIAL_STATE;
  }
}

export function normalizeTitleKey(title: string): string {
  return title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[(\[]\d{4}[)\]]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

interface StoreContextValue {
  state: PersistedState;
  adultSession: boolean;
  setAdultSession: (v: boolean) => void;
  adultActive: boolean;
  updateSettings: (patch: Partial<AppSettings>) => void;
  toggleMyList: (t: TitleItem) => boolean;
  isInMyList: (id: string) => boolean;
  toggleFavSite: (s: SiteEntry) => boolean;
  isFavSite: (url: string) => boolean;
  addCustomSite: (rawUrl: string, adult?: boolean) => void;
  toggleFavChannel: (url: string) => boolean;
  isFavChannel: (url: string) => boolean;
  recordHistory: (entry: Omit<HistoryEntry, 'time' | 'pos' | 'dur' | 'posEpisode' | 'posAt' | 'done'>) => void;
  savePlaybackPosition: (
    title: string,
    episode: string,
    posMs: number,
    durMs: number,
    meta?: { id?: string; type?: 'movie' | 'series'; tmdb?: string; anime?: boolean; image?: string; site?: string; siteUrl?: string }
  ) => void;
  removeHistoryEntry: (title: string) => void;
  recordIptvHistory: (ch: ChannelItem) => void;
  togglePinIptv: (pin: IptvPin) => boolean;
  addRecentSearch: (q: string) => void;
  setSiteOrder: (keys: string[]) => void;
  setSiteAudioPref: (siteKey: string, val: string) => void;
  clearHistory: () => void;
  clearIptvHistory: () => void;
  clearFavorites: () => void;
  clearMyList: () => void;
  exportBackup: () => string;
  importBackup: (json: string) => boolean;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<PersistedState>(loadState);
  const [adultSession, setAdultSession] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota error
    }
  }, [state]);

  useEffect(() => {
    document.documentElement.dir = state.settings.uiLang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = state.settings.uiLang;
  }, [state.settings.uiLang]);

  const adultActive = adultSession || state.settings.adultPerm;

  const updateSettings = (patch: Partial<AppSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }));
  };

  const isInMyList = (id: string) => state.myList.some((x) => x.id === id);

  const toggleMyList = (t: TitleItem): boolean => {
    let added = false;
    setState((prev) => {
      const exists = prev.myList.some((x) => x.id === t.id);
      added = !exists;
      return {
        ...prev,
        myList: exists ? prev.myList.filter((x) => x.id !== t.id) : [t, ...prev.myList]
      };
    });
    return added;
  };

  const isFavSite = (url: string) => state.favSites.some((s) => s.url === url);

  const toggleFavSite = (s: SiteEntry): boolean => {
    let added = false;
    setState((prev) => {
      const exists = prev.favSites.some((x) => x.url === s.url);
      added = !exists;
      return {
        ...prev,
        favSites: exists ? prev.favSites.filter((x) => x.url !== s.url) : [s, ...prev.favSites]
      };
    });
    return added;
  };

  const addCustomSite = (rawUrl: string, adult = false) => {
    const url = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
    let host = url;
    try {
      host = new URL(url).hostname.replace(/^www\./i, '');
    } catch {
      return;
    }
    const site: SiteEntry = {
      name: host,
      url,
      mirrors: [],
      tagList: ['Custom'],
      tags: 'Custom',
      group: '',
      pick: false,
      index: false,
      adult,
      key: host.replace(/\.[^.]+$/, '')
    };
    setState((prev) => {
      if (adult) {
        if (prev.adultCustomSites.some((x) => x.url === url)) return prev;
        return { ...prev, adultCustomSites: [site, ...prev.adultCustomSites] };
      }
      if (prev.favSites.some((x) => x.url === url)) return prev;
      return { ...prev, favSites: [site, ...prev.favSites] };
    });
  };

  const isFavChannel = (url: string) => state.favChannels.includes(url);

  const toggleFavChannel = (url: string): boolean => {
    let added = false;
    setState((prev) => {
      const exists = prev.favChannels.includes(url);
      added = !exists;
      return {
        ...prev,
        favChannels: exists ? prev.favChannels.filter((u) => u !== url) : [url, ...prev.favChannels]
      };
    });
    return added;
  };

  const recordHistory = (entry: Omit<HistoryEntry, 'time' | 'pos' | 'dur' | 'posEpisode' | 'posAt' | 'done'>) => {
    const key = normalizeTitleKey(entry.title);
    if (!key) return;
    setState((prev) => {
      const existing = prev.history.find((h) => normalizeTitleKey(h.title) === key);
      const nextEntry: HistoryEntry = {
        ...entry,
        image: entry.image || existing?.image || '',
        time: Date.now(),
        pos: existing?.pos ?? 0,
        dur: existing?.dur ?? 0,
        posEpisode: existing?.posEpisode ?? '',
        posAt: existing?.posAt ?? 0,
        done: existing?.done ?? false
      };
      const filtered = prev.history.filter((h) => normalizeTitleKey(h.title) !== key);
      const siteKey = entry.siteUrl ? entry.siteUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].replace(/\.[^.]+$/, '') : '';
      const nextPlays = { ...prev.sitePlays };
      if (siteKey) {
        nextPlays[siteKey] = { ...(nextPlays[siteKey] || {}), [key]: 1 };
      }
      return {
        ...prev,
        history: [nextEntry, ...filtered].slice(0, 60),
        sitePlays: nextPlays
      };
    });
  };

  const savePlaybackPosition = (
    title: string,
    episode: string,
    posMs: number,
    durMs: number,
    meta?: { id?: string; type?: 'movie' | 'series'; tmdb?: string; anime?: boolean; image?: string; site?: string; siteUrl?: string }
  ) => {
    const key = normalizeTitleKey(title);
    if (!key) return;
    setState((prev) => {
      const idx = prev.history.findIndex((h) => (meta?.id && h.id === meta.id) || normalizeTitleKey(h.title) === key);
      const done = durMs > 0 && posMs > durMs - 120_000;
      const nextPos = done || posMs < 3_000 ? 0 : posMs;
      if (idx < 0) {
        const created: HistoryEntry = {
          site: meta?.site || 'Orso Stream',
          siteUrl: meta?.siteUrl || '',
          title,
          url: meta?.siteUrl || '',
          image: meta?.image || '',
          episode,
          time: Date.now(),
          pos: nextPos,
          dur: durMs,
          posEpisode: episode,
          posAt: Date.now(),
          done,
          id: meta?.id || '',
          type: meta?.type || '',
          tmdb: meta?.tmdb || '',
          anime: Boolean(meta?.anime)
        };
        return { ...prev, history: [created, ...prev.history].slice(0, 60) };
      }
      const copy = [...prev.history];
      copy[idx] = {
        ...copy[idx],
        time: Date.now(),
        episode: episode || copy[idx].episode,
        pos: nextPos,
        dur: durMs,
        posEpisode: episode,
        posAt: Date.now(),
        done
      };
      // Move updated item to front of Continue Watching
      const [updated] = copy.splice(idx, 1);
      return { ...prev, history: [updated, ...copy] };
    });
  };

  const removeHistoryEntry = (title: string) => {
    const key = normalizeTitleKey(title);
    setState((prev) => ({
      ...prev,
      history: prev.history.filter((h) => normalizeTitleKey(h.title) !== key)
    }));
  };

  const recordIptvHistory = (ch: ChannelItem) => {
    setState((prev) => ({
      ...prev,
      iptvHistory: [ch, ...prev.iptvHistory.filter((x) => x.url !== ch.url)].slice(0, 20)
    }));
  };

  const togglePinIptv = (pin: IptvPin): boolean => {
    let added = false;
    setState((prev) => {
      const exists = prev.iptvPins.some(
        (p) => p.country === pin.country && p.category === pin.category && p.language === pin.language
      );
      added = !exists;
      return {
        ...prev,
        iptvPins: exists
          ? prev.iptvPins.filter(
              (p) => !(p.country === pin.country && p.category === pin.category && p.language === pin.language)
            )
          : [pin, ...prev.iptvPins]
      };
    });
    return added;
  };

  const addRecentSearch = (q: string) => {
    const clean = q.trim();
    if (!clean) return;
    setState((prev) => ({
      ...prev,
      recentSearches: [clean, ...prev.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 12)
    }));
  };

  const setSiteOrder = (keys: string[]) => setState((prev) => ({ ...prev, siteOrder: keys }));
  const setSiteAudioPref = (siteKey: string, val: string) =>
    setState((prev) => ({ ...prev, siteAudioPref: { ...prev.siteAudioPref, [siteKey]: val } }));
  const clearHistory = () => setState((prev) => ({ ...prev, history: [] }));
  const clearIptvHistory = () => setState((prev) => ({ ...prev, iptvHistory: [] }));
  const clearFavorites = () => setState((prev) => ({ ...prev, favSites: [], favChannels: [] }));
  const clearMyList = () => setState((prev) => ({ ...prev, myList: [] }));

  const exportBackup = () => JSON.stringify(state, null, 2);

  const importBackup = (json: string): boolean => {
    try {
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object') return false;
      setState({
        ...INITIAL_STATE,
        ...parsed,
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) }
      });
      return true;
    } catch {
      return false;
    }
  };

  return (
    <StoreContext.Provider
      value={{
        state,
        adultSession,
        setAdultSession,
        adultActive,
        updateSettings,
        toggleMyList,
        isInMyList,
        toggleFavSite,
        isFavSite,
        addCustomSite,
        toggleFavChannel,
        isFavChannel,
        recordHistory,
        savePlaybackPosition,
        removeHistoryEntry,
        recordIptvHistory,
        togglePinIptv,
        addRecentSearch,
        setSiteOrder,
        setSiteAudioPref,
        clearHistory,
        clearIptvHistory,
        clearFavorites,
        clearMyList,
        exportBackup,
        importBackup
      }}
    >
      {children}
    </StoreContext.Provider>
  );
};

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be inside StoreProvider');
  return ctx;
}
