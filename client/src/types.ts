export interface TitleItem {
  id: string;
  tmdb: string;
  type: 'movie' | 'series';
  name: string;
  year: string;
  rating: string;
  poster: string;
  background: string;
  overview: string;
  runtime: string;
  genres: string;
  cast: string;
  director: string;
  writer: string;
  country: string;
  awards: string;
  status: string;
  trailer: string;
  logo: string;
  age: string;
  rt: string;
  people: Array<{ name: string; role: string; photo: string }>;
  released: string;
  anime: boolean;
  tags: string;
  episodes: Array<{ season: number; number: number; title: string; overview: string; thumb: string }>;
}

export interface SiteEntry {
  name: string;
  url: string;
  mirrors: string[];
  tagList: string[];
  tags: string;
  group: string;
  pick: boolean;
  index: boolean;
  adult: boolean;
  key: string;
}

export interface ChannelItem {
  name: string;
  logo: string;
  url: string;
  ua: string;
  ref: string;
  country: string;
  group: string;
  source: string;
  playlist: string;
  cats: string[];
  langs: string[];
  adult: boolean;
}

export interface SportsEvent {
  title: string;
  league: string;
  sport: string;
  start: number;
  end: number;
  score: number;
  logos: string[];
  links: Array<{ name: string; url: string }>;
}

export interface HistoryEntry {
  site: string;
  siteUrl: string;
  title: string;
  url: string;
  image: string;
  episode: string;
  time: number;
  pos: number;
  dur: number;
  posEpisode: string;
  posAt: number;
  done: boolean;
  id: string;
  type: 'movie' | 'series' | '';
  tmdb: string;
  anime: boolean;
}

export interface IptvPin {
  country: string;
  category: string;
  language: string;
}

export interface AppSettings {
  region: string;
  uiLang: 'it' | 'en' | 'es' | 'pt' | 'de' | 'hi' | 'id' | 'ar';
  aioUrl: string;
  orsoPlayer: boolean;
  highestQuality: number; // 0 = Auto, 2160, 1080, 720, 480
  swipeGestures: boolean;
  autoSkipIntro: boolean;
  volumeBoost: number; // 0-20 dB
  dialogBoost: number; // 0-20
  subLang: string;
  subSize: number; // px
  subPos: number; // bottom %
  subColor: string;
  subBg: boolean;
  subAddonUrl: string;
  subdlKey: string;
  adBlock: boolean;
  lightPages: boolean;
  loadingCats: boolean;
  hideOfflineIptv: boolean;
  adultPerm: boolean;
  simklToken: string;
  punchPlayToken: string;
  malToken: string;
  anilistToken: string;
}

export interface PlayRequest {
  streamUrl: string;
  directUrl?: string;
  title: string;
  subtitle?: string;
  poster?: string;
  imdb?: string;
  tmdb?: string;
  mediaType?: 'movie' | 'series';
  anime?: boolean;
  season?: number;
  episode?: number;
  episodes?: Array<{ season: number; number: number; title: string; overview: string; thumb: string }>;
  isLive?: boolean;
  siteName?: string;
  siteUrl?: string;
  pageUrl?: string;
  extractionId?: string;
  channels?: ChannelItem[];
  startPosSec?: number;
}
