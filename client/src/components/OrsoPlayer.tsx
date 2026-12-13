import type HlsType from 'hls.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Airplay,
  Captions,
  ChevronLeft,
  Download,
  FastForward,
  Gauge,
  Home,
  Layers,
  ListVideo,
  Maximize,
  MoreVertical,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Server,
  SkipBack,
  SkipForward,
  Volume2,
  X
} from 'lucide-react';
import { api, type ExtractionState } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { PlayRequest } from '../types';

interface VttCue {
  start: number;
  end: number;
  text: string;
}

function parseVttTime(ts: string): number {
  const parts = ts.trim().replace(',', '.').split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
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

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

interface OrsoPlayerProps {
  request: PlayRequest;
  onClose: () => void;
  onSelectEpisode: (season: number, episode: number) => void;
  onSelectChannel: (idx: number) => void;
  onSwitchToSite: () => void;
  onToast: (msg: string) => void;
}

const SUB_COLORS = [
  { name: 'White', val: '#FFFFFF' },
  { name: 'Yellow', val: '#FFE14D' },
  { name: 'Cyan', val: '#5CE1E6' },
  { name: 'Green', val: '#6EE7B7' },
  { name: 'Pink', val: '#FF8FAB' },
  { name: 'Orange', val: '#FFA94D' }
];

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

export const OrsoPlayer: React.FC<OrsoPlayerProps> = ({
  request,
  onClose,
  onSelectEpisode,
  onSelectChannel,
  onSwitchToSite,
  onToast
}) => {
  const { state, updateSettings, savePlaybackPosition } = useStore();
  const lang = state.settings.uiLang;

  const rootRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);

  const [hudVisible, setHudVisible] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [buffering, setBuffering] = useState(true);
  const [playError, setPlayError] = useState<string>('');
  const [reloadTick, setReloadTick] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [zoom, setZoom] = useState<'contain' | 'cover' | 'fill'>('contain');
  const [brightness, setBrightness] = useState(1);
  const [debugOverlay, setDebugOverlay] = useState(false);
  const [scrobbleSent, setScrobbleSent] = useState(false);

  // Subtitles & Skips
  const [cues, setCues] = useState<VttCue[]>([]);
  const [vttBlobUrl, setVttBlobUrl] = useState<string>('');
  const [subOffsetSec, setSubOffsetSec] = useState(0);
  const [skips, setSkips] = useState<Array<{ kind: 'intro' | 'recap' | 'credits' | 'preview'; startMs: number; endMs: number }>>([]);
  const [extState, setExtState] = useState<ExtractionState | null>(null);

  // HLS levels / audio tracks
  const [hlsLevels, setHlsLevels] = useState<Array<{ idx: number; label: string }>>([]);
  const [currentLevel, setCurrentLevel] = useState(-1);

  // Active sub-panels
  const [sheet, setSheet] = useState<null | 'subs' | 'subsSearch' | 'subsSettings' | 'episodes' | 'servers' | 'quality' | 'speed' | 'more' | 'boost'>(null);
  const [subSearchLang, setSubSearchLang] = useState(state.settings.subLang || 'ita');
  const [subResults, setSubResults] = useState<Array<{ url: string; lang: string; release: string; encoding: string; source: string }>>([]);
  const [subSearching, setSubSearching] = useState(false);

  // Gesture feedback
  const [gestureLabel, setGestureLabel] = useState('');
  const tapState = useRef<{ lastTap: number; lastX: number; holdTimer?: number; holding2x?: boolean; startY?: number; startX?: number; startBright?: number; startVol?: number; swiping?: 'bright' | 'vol' | null }>({
    lastTap: 0,
    lastX: 0
  });
  const hudTimer = useRef<number | null>(null);
  const lastSavedAtRef = useRef(0);

  const persistProgressNow = () => {
    const v = videoRef.current;
    if (!v || request.isLive) return;
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
    const cur = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    if (cur <= 0 && dur <= 0) return;
    const epTag = request.season && request.episode ? `S${request.season} E${request.episode}` : '';
    savePlaybackPosition(request.title, epTag, cur * 1000, dur * 1000, {
      id: request.imdb,
      type: request.mediaType,
      tmdb: request.tmdb,
      anime: request.anime,
      image: request.poster,
      site: request.siteName,
      siteUrl: request.siteUrl
    });
  };

  const resetHudTimer = () => {
    if (hudTimer.current) clearTimeout(hudTimer.current);
    hudTimer.current = window.setTimeout(() => {
      if (!sheet) setHudVisible(false);
    }, 4000);
  };

  // Load stream into <video> (native HLS on iOS Safari, hls.js elsewhere)
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    hlsRef.current?.destroy();
    hlsRef.current = null;
    setBuffering(true);
    setPlayError('');

    const url = request.streamUrl;
    const isM3u8 = url.includes('m3u8') || url.includes('/api/proxy/m3u8');

    const applyStart = () => {
      setBuffering(false);
      if (request.startPosSec && request.startPosSec > 5 && !request.isLive) {
        video.currentTime = request.startPosSec;
        onToast(`Ripreso da ${formatTime(request.startPosSec)}`);
      }
      void video.play().catch(() => setPlaying(false));
    };

    let cancelled = false;
    let recoveredOnce = false;
    if (isM3u8 && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = url;
      video.addEventListener('loadedmetadata', applyStart, { once: true });
    } else if (isM3u8) {
      // Dynamically load hls.js only on non-Safari browsers (iOS Safari skips 598KB completely)
      void import('hls.js').then(({ default: Hls }) => {
        if (cancelled || !Hls.isSupported()) return;
        const hls = new Hls({
          enableWorker: true,
          lowLatencyMode: Boolean(request.isLive),
          maxBufferLength: 30
        });
        hlsRef.current = hls;
        hls.loadSource(url);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
          setHlsLevels(
            data.levels.map((l, idx) => ({
              idx,
              label: l.height ? `${l.height}p` : `Track ${idx + 1}`
            }))
          );
          applyStart();
        });
        hls.on(Hls.Events.ERROR, (_e, data) => {
          if (!data.fatal) return;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredOnce) {
            recoveredOnce = true;
            hls.recoverMediaError();
            return;
          }
          setBuffering(false);
          setPlayError(data.details || 'Errore riproduzione stream HLS');
        });
      });
    } else {
      video.src = url;
      video.addEventListener('loadedmetadata', applyStart, { once: true });
    }

    // MediaSession for iOS Lock Screen & Control Center
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: request.title,
        artist: request.subtitle || request.siteName || 'Orso Stream',
        artwork: request.poster ? [{ src: request.poster, sizes: '512x512', type: 'image/jpeg' }] : []
      });
      navigator.mediaSession.setActionHandler('play', () => void video.play());
      navigator.mediaSession.setActionHandler('pause', () => video.pause());
      navigator.mediaSession.setActionHandler('seekbackward', () => (video.currentTime = Math.max(0, video.currentTime - 10)));
      navigator.mediaSession.setActionHandler('seekforward', () => (video.currentTime += 10));
    }

    // Fetch skip times & extraction controls
    if (request.imdb || request.tmdb) {
      void api
        .skips(request.tmdb || '', request.imdb || '', Boolean(request.anime), request.season || 0, request.episode || 0)
        .then((r) => setSkips(r.skips))
        .catch(() => undefined);
    }
    if (request.extractionId) {
      void api
        .pollExtraction(request.extractionId)
        .then(setExtState)
        .catch(() => undefined);
    }

    // Simkl / PunchPlay start scrobble
    if (request.imdb) {
      const ep = request.season && request.episode ? { season: request.season, number: request.episode } : undefined;
      if (state.settings.simklToken) {
        void api.simklScrobble({ token: state.settings.simklToken, action: 'start', imdb: request.imdb, episode: ep, progress: 0 });
      }
      if (state.settings.punchPlayToken) {
        void api.punchPlayScrobble({ token: state.settings.punchPlayToken, action: 'start', imdb: request.imdb, type: request.mediaType || 'movie', episode: ep, progress: 0 });
      }
    }

    resetHudTimer();

    const onHide = () => {
      if (document.visibilityState === 'hidden') persistProgressNow();
    };
    window.addEventListener('pagehide', persistProgressNow);
    document.addEventListener('visibilitychange', onHide);

    return () => {
      cancelled = true;
      persistProgressNow();
      window.removeEventListener('pagehide', persistProgressNow);
      document.removeEventListener('visibilitychange', onHide);
      hlsRef.current?.destroy();
      if (hudTimer.current) clearTimeout(hudTimer.current);
    };
  }, [request.streamUrl, reloadTick]);

  // Desktop keyboard shortcuts + Blob URL cleanup on unmount
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const v = videoRef.current;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      } else if ((e.key === 'm' || e.key === 'M') && v) {
        v.muted = !v.muted;
        onToast(v.muted ? 'Audio disattivato' : 'Audio attivo');
      } else if (e.key === 'Escape') {
        if (sheet) setSheet(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sheet]);

  useEffect(() => {
    return () => {
      if (vttBlobUrl) URL.revokeObjectURL(vttBlobUrl);
    };
  }, [vttBlobUrl]);

  // Apply sound boost via WebAudio when boost > 0
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const boost = state.settings.volumeBoost + state.settings.dialogBoost * 0.5;
    if (boost <= 0) {
      if (gainNodeRef.current) gainNodeRef.current.gain.value = 1;
      return;
    }
    try {
      if (!audioCtxRef.current) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        const src = ctx.createMediaElementSource(video);
        const gain = ctx.createGain();
        src.connect(gain);
        gain.connect(ctx.destination);
        audioCtxRef.current = ctx;
        gainNodeRef.current = gain;
      }
      if (audioCtxRef.current.state === 'suspended') void audioCtxRef.current.resume();
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = Math.min(4, Math.pow(10, boost / 20));
      }
    } catch {
      // ignore on strict iOS CORS streams
    }
  }, [state.settings.volumeBoost, state.settings.dialogBoost]);

  // Handle timeupdate, periodic progress save (5s), auto-skip, 80% tracker scrobble
  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    setDuration(v.duration || 0);
    if (v.buffered.length > 0) {
      setBufferedEnd(v.buffered.end(v.buffered.length - 1));
    }
    const now = Date.now();
    if (!request.isLive && now - lastSavedAtRef.current > 5000) {
      lastSavedAtRef.current = now;
      persistProgressNow();
    }
    const posMs = v.currentTime * 1000;
    const durMs = (v.duration || 0) * 1000;

    if (state.settings.autoSkipIntro && durMs > 0) {
      const hit = skips.find((s) => (s.kind === 'intro' || s.kind === 'recap') && posMs >= s.startMs && posMs < s.endMs - 1500);
      if (hit && hit.endMs > posMs) {
        v.currentTime = hit.endMs / 1000;
        onToast(hit.kind === 'intro' ? 'Intro saltata' : 'Riassunto saltato');
      }
    }

    if (!scrobbleSent && durMs > 60_000 && posMs / durMs >= 0.8 && request.imdb) {
      setScrobbleSent(true);
      const ep = request.season && request.episode ? { season: request.season, number: request.episode } : undefined;
      if (state.settings.simklToken) {
        void api.simklScrobble({ token: state.settings.simklToken, action: 'stop', imdb: request.imdb, episode: ep, progress: 85 });
      }
      if (state.settings.punchPlayToken) {
        void api.punchPlayScrobble({ token: state.settings.punchPlayToken, action: 'stop', imdb: request.imdb, type: request.mediaType || 'movie', episode: ep, progress: 85 });
      }
      if (request.anime && request.episode && (state.settings.malToken || state.settings.anilistToken)) {
        void api.animeIds(request.imdb, request.season || 1, request.episode).then(({ ids }) => {
          const epNum = Number(ids.episode || request.episode);
          if (state.settings.malToken && ids.mal) void api.malProgress(state.settings.malToken, Number(ids.mal), epNum);
          if (state.settings.anilistToken && ids.anilist) void api.anilistProgress(state.settings.anilistToken, Number(ids.anilist), epNum);
        });
      }
    }
  };

  const activeSkip = useMemo(() => {
    const posMs = currentTime * 1000;
    const durMs = duration * 1000;
    return skips.find((s) => {
      if ((s.kind === 'credits' || s.kind === 'preview') && durMs > 0 && s.startMs < (durMs * 2) / 3) return false;
      const end = s.endMs < 0 ? durMs : s.endMs;
      return posMs >= s.startMs && posMs < end;
    });
  }, [skips, currentTime, duration]);

  const activeCueText = useMemo(() => {
    if (cues.length === 0) return '';
    const tSec = currentTime - subOffsetSec;
    return cues
      .filter((c) => tSec >= c.start && tSec <= c.end)
      .map((c) => c.text)
      .join('\n');
  }, [cues, currentTime, subOffsetSec]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
      setPlaying(true);
    } else {
      v.pause();
      setPlaying(false);
    }
    resetHudTimer();
  };

  const seekBy = (delta: number) => {
    const v = videoRef.current;
    if (!v || request.isLive) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 999999, v.currentTime + delta));
    setGestureLabel(delta > 0 ? `+${delta}s` : `${delta}s`);
    window.setTimeout(() => setGestureLabel(''), 700);
  };

  // Touch Gestures (Double tap seek/play, Hold 2x, Vertical swipe brightness/volume)
  const onTouchStart = (e: React.TouchEvent) => {
    if (sheet) return;
    const touch = e.touches[0];
    const w = window.innerWidth;
    tapState.current.startX = touch.clientX;
    tapState.current.startY = touch.clientY;
    tapState.current.startBright = brightness;
    tapState.current.startVol = videoRef.current?.volume ?? 1;
    tapState.current.swiping = null;
    tapState.current.holding2x = false;

    tapState.current.holdTimer = window.setTimeout(() => {
      if (tapState.current.swiping) return;
      tapState.current.holding2x = true;
      if (touch.clientX > w / 2 && videoRef.current) {
        videoRef.current.playbackRate = 2;
        setGestureLabel('2x ⏩');
      } else {
        seekBy(-10);
        setGestureLabel('⏪ -10s');
      }
    }, 450);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!state.settings.swipeGestures || sheet) return;
    const touch = e.touches[0];
    const dx = touch.clientX - (tapState.current.startX ?? touch.clientX);
    const dy = touch.clientY - (tapState.current.startY ?? touch.clientY);
    if (!tapState.current.swiping && Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
      if (tapState.current.holdTimer) clearTimeout(tapState.current.holdTimer);
      tapState.current.swiping = (tapState.current.startX ?? 0) < window.innerWidth / 2 ? 'bright' : 'vol';
    }
    if (tapState.current.swiping === 'bright') {
      const nextB = Math.max(0.25, Math.min(1, (tapState.current.startBright ?? 1) - dy / 260));
      setBrightness(nextB);
      setGestureLabel(`☀️ ${Math.round(nextB * 100)}%`);
    } else if (tapState.current.swiping === 'vol' && videoRef.current) {
      const nextV = Math.max(0, Math.min(1, (tapState.current.startVol ?? 1) - dy / 260));
      videoRef.current.volume = nextV;
      setGestureLabel(`🔊 ${Math.round(nextV * 100)}%`);
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (tapState.current.holdTimer) clearTimeout(tapState.current.holdTimer);
    if (tapState.current.holding2x) {
      if (videoRef.current) videoRef.current.playbackRate = speed;
      setGestureLabel('');
      return;
    }
    if (tapState.current.swiping) {
      setGestureLabel('');
      return;
    }
    if (sheet) return;
    const x = e.changedTouches[0]?.clientX ?? window.innerWidth / 2;
    const now = Date.now();
    const w = window.innerWidth;
    if (now - tapState.current.lastTap < 270) {
      tapState.current.lastTap = 0;
      if (x < w / 3) seekBy(-10);
      else if (x > (w * 2) / 3) seekBy(10);
      else togglePlay();
    } else {
      tapState.current.lastTap = now;
      tapState.current.lastX = x;
      window.setTimeout(() => {
        if (tapState.current.lastTap === now) {
          setHudVisible((v) => !v);
          resetHudTimer();
        }
      }, 280);
    }
  };

  const openAirPlay = () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void }) | null;
    if (v?.webkitShowPlaybackTargetPicker) {
      v.webkitShowPlaybackTargetPicker();
    } else {
      onToast('AirPlay disponibile su Safari iOS');
    }
  };

  const togglePiP = async () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitSetPresentationMode?: (m: string) => void; webkitPresentationMode?: string }) | null;
    if (!v) return;
    try {
      if (v.webkitSetPresentationMode) {
        v.webkitSetPresentationMode(v.webkitPresentationMode === 'picture-in-picture' ? 'inline' : 'picture-in-picture');
      } else if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      onToast('Picture in Picture non disponibile');
    }
  };

  const toggleFullscreen = async () => {
    const v = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    const el = rootRef.current;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (el?.requestFullscreen) {
        await el.requestFullscreen();
      } else if (v?.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const runSubSearch = async (searchLang: string) => {
    if (!request.imdb) {
      onToast('IMDb ID necessario per cercare sottotitoli');
      return;
    }
    setSubSearching(true);
    try {
      const res = await api.searchSubtitles(
        request.imdb,
        request.season || 0,
        request.episode || 0,
        searchLang,
        state.settings.subAddonUrl,
        state.settings.subdlKey
      );
      setSubResults(res.results);
    } catch {
      onToast('Errore ricerca sottotitoli');
    } finally {
      setSubSearching(false);
    }
  };

  const loadSubtitleUrl = async (subUrl: string, encoding = '', subLang = 'eng') => {
    try {
      const proxied = `/api/subtitles/vtt?url=${encodeURIComponent(subUrl)}&encoding=${encodeURIComponent(encoding)}&lang=${encodeURIComponent(subLang)}&season=${request.season || 0}&episode=${request.episode || 0}`;
      const res = await fetch(proxied);
      if (!res.ok) throw new Error('Load failed');
      const vttText = await res.text();
      setCues(parseVttCues(vttText));
      setVttBlobUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(new Blob([vttText], { type: 'text/vtt' }));
      });
      setSheet(null);
      onToast('Sottotitoli caricati');
    } catch {
      onToast('Impossibile caricare il file sottotitoli');
    }
  };

  const currentEpIdx = useMemo(() => {
    if (!request.episodes || !request.season || !request.episode) return -1;
    return request.episodes.findIndex((e) => e.season === request.season && e.number === request.episode);
  }, [request.episodes, request.season, request.episode]);

  const prevEp = currentEpIdx > 0 ? request.episodes?.[currentEpIdx - 1] : null;
  const nextEp = currentEpIdx >= 0 && request.episodes && currentEpIdx < request.episodes.length - 1 ? request.episodes[currentEpIdx + 1] : null;

  return (
    <div ref={rootRef} className="player-root" onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <video
        ref={videoRef}
        className="player-video"
        playsInline
        autoPlay
        crossOrigin={request.streamUrl.startsWith('/api/') ? 'anonymous' : undefined}
        style={{ objectFit: zoom, filter: `brightness(${brightness})` }}
        onWaiting={() => setBuffering(true)}
        onCanPlay={() => setBuffering(false)}
        onPlaying={() => {
          setPlaying(true);
          setBuffering(false);
          setPlayError('');
        }}
        onPause={() => {
          setPlaying(false);
          persistProgressNow();
        }}
        onError={() => {
          setBuffering(false);
          setPlayError('Impossibile riprodurre questo flusso video');
        }}
        onTimeUpdate={onTimeUpdate}
      >
        {vttBlobUrl && <track kind="subtitles" src={vttBlobUrl} srcLang={subSearchLang} label="Subtitles" default />}
      </video>

      {/* Buffering Spinner */}
      {buffering && !playError && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
            zIndex: 15
          }}
        >
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              border: '3px solid rgba(255,255,255,0.2)',
              borderTopColor: 'var(--accent)',
              animation: 'spin 0.8s linear infinite'
            }}
          />
        </div>
      )}

      {/* Playback Error Recovery Overlay */}
      {playError && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 40,
            background: 'rgba(14,12,19,0.9)',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            textAlign: 'center'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ maxWidth: 340, display: 'grid', gap: 12 }}>
            <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>{playError}</div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn-primary" onClick={() => setReloadTick((n) => n + 1)} type="button">
                Riprova
              </button>
              {request.pageUrl && (
                <button className="btn-secondary" onClick={onSwitchToSite} type="button">
                  Usa player del sito
                </button>
              )}
              <button className="btn-secondary" onClick={onClose} type="button">
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Subtitle Overlay */}
      {activeCueText && (
        <div
          style={{
            position: 'absolute',
            left: '6%',
            right: '6%',
            bottom: `${state.settings.subPos}%`,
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
              padding: state.settings.subBg ? '4px 10px' : '0',
              borderRadius: 8,
              background: state.settings.subBg ? 'rgba(0, 0, 0, 0.68)' : 'transparent',
              textShadow: '0 2px 4px rgba(0,0,0,0.9)'
            }}
          >
            {activeCueText}
          </span>
        </div>
      )}

      {/* Gesture Badge */}
      {gestureLabel && (
        <div
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            background: 'rgba(14,12,19,0.85)',
            border: '1px solid var(--accent)',
            padding: '10px 18px',
            borderRadius: 14,
            fontWeight: 800,
            fontSize: '1.1rem',
            pointerEvents: 'none',
            zIndex: 20
          }}
        >
          {gestureLabel}
        </div>
      )}

      {/* Skip Intro / Next Episode Floating Pill */}
      {activeSkip && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            if ((activeSkip.kind === 'credits' || activeSkip.kind === 'preview') && nextEp) {
              onSelectEpisode(nextEp.season, nextEp.number);
            } else if (videoRef.current && activeSkip.endMs > 0) {
              videoRef.current.currentTime = activeSkip.endMs / 1000;
            }
          }}
          className="btn-primary"
          style={{ position: 'absolute', right: 16, bottom: hudVisible ? 116 : 26, zIndex: 25, borderRadius: 999, padding: '10px 16px' }}
          type="button"
        >
          {activeSkip.kind === 'intro'
            ? t(lang, 'skipIntro')
            : activeSkip.kind === 'recap'
              ? t(lang, 'skipRecap')
              : nextEp
                ? t(lang, 'nextEpisode')
                : 'Salta titoli'}
        </button>
      )}

      {/* Debug Overlay */}
      {debugOverlay && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(64px + var(--safe-top))',
            left: 14,
            background: 'rgba(14,12,19,0.86)',
            border: '1px solid var(--line)',
            borderRadius: 12,
            padding: '8px 12px',
            fontSize: '0.72rem',
            fontFamily: 'monospace',
            pointerEvents: 'none',
            zIndex: 22
          }}
        >
          <div>Res: {videoRef.current?.videoWidth}x{videoRef.current?.videoHeight}</div>
          <div>Buffer: {Math.max(0, bufferedEnd - currentTime).toFixed(1)}s</div>
          <div>Speed: {speed}x · Zoom: {zoom}</div>
          <div>Host: {request.directUrl ? new URL(request.directUrl).hostname : 'proxied'}</div>
        </div>
      )}

      {/* HUD */}
      <div className={`player-hud ${hudVisible ? '' : 'hidden'}`} onClick={() => { setHudVisible((v) => !v); resetHudTimer(); }}>
        {/* Top Bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} onClick={(e) => e.stopPropagation()}>
          <button className="icon-pill" onClick={onClose} type="button">
            <ChevronLeft size={22} />
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: '0.96rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {request.title}
            </div>
            <div style={{ fontSize: '0.75rem', color: '#cfc7de' }}>
              {request.isLive ? '🔴 LIVE' : [request.season && request.episode ? `S${request.season} E${request.episode}` : '', request.subtitle, request.siteName].filter(Boolean).join(' · ')}
            </div>
          </div>
          <button className="icon-pill" onClick={openAirPlay} type="button" title="AirPlay">
            <Airplay size={18} />
          </button>
          <button className="icon-pill" onClick={() => void togglePiP()} type="button" title="PiP">
            <PictureInPicture2 size={18} />
          </button>
          <button className="icon-pill" onClick={onClose} type="button" title="Home">
            <Home size={18} />
          </button>
          <button className="icon-pill" onClick={() => void toggleFullscreen()} type="button" title="Fullscreen">
            <Maximize size={18} />
          </button>
        </div>

        {/* Center Transport Controls */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 28 }} onClick={(e) => e.stopPropagation()}>
          {prevEp && (
            <button className="icon-pill" style={{ width: 46, height: 46 }} onClick={() => onSelectEpisode(prevEp.season, prevEp.number)} type="button">
              <SkipBack size={22} />
            </button>
          )}
          {!request.isLive && (
            <button className="icon-pill" style={{ width: 48, height: 48 }} onClick={() => seekBy(-10)} type="button">
              <RotateCcw size={22} />
            </button>
          )}
          <button
            className="icon-pill"
            style={{ width: 64, height: 64, background: 'rgba(255, 59, 92, 0.92)' }}
            onClick={togglePlay}
            type="button"
          >
            {playing ? <Pause size={30} /> : <Play size={30} />}
          </button>
          {!request.isLive && (
            <button className="icon-pill" style={{ width: 48, height: 48 }} onClick={() => seekBy(10)} type="button">
              <RotateCw size={22} />
            </button>
          )}
          {nextEp && (
            <button className="icon-pill" style={{ width: 46, height: 46 }} onClick={() => onSelectEpisode(nextEp.season, nextEp.number)} type="button">
              <SkipForward size={22} />
            </button>
          )}
        </div>

        {/* Bottom Scrubber + Toolbar */}
        <div onClick={(e) => e.stopPropagation()}>
          {!request.isLive && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span style={{ fontSize: '0.76rem', fontVariantNumeric: 'tabular-nums', minWidth: 42 }}>{formatTime(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={currentTime}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setCurrentTime(v);
                  if (videoRef.current) videoRef.current.currentTime = v;
                }}
                style={{ flex: 1, accentColor: 'var(--accent)' }}
              />
              <span style={{ fontSize: '0.76rem', fontVariantNumeric: 'tabular-nums', minWidth: 42, textAlign: 'right' }}>{formatTime(duration)}</span>
            </div>
          )}

          <div className="chips-row" style={{ padding: 0 }}>
            {(request.episodes?.length || request.channels?.length) && (
              <button className="chip" onClick={() => setSheet('episodes')} type="button">
                <ListVideo size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {request.isLive ? t(lang, 'channels') : t(lang, 'episodes')}
              </button>
            )}
            <button className="chip" onClick={() => setSheet('subs')} type="button">
              <Captions size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {t(lang, 'subtitles')}
            </button>
            {extState && extState.servers && extState.servers.length > 0 && (
              <button className="chip" onClick={() => setSheet('servers')} type="button">
                <Server size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {t(lang, 'servers')}
              </button>
            )}
            {(hlsLevels.length > 0 || (extState?.qualities && extState.qualities.length > 0)) && (
              <button className="chip" onClick={() => setSheet('quality')} type="button">
                <Layers size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                {t(lang, 'quality')}
              </button>
            )}
            <button className="chip" onClick={() => setSheet('speed')} type="button">
              <Gauge size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {speed}x
            </button>
            <button className="chip" onClick={() => setSheet('more')} type="button">
              <MoreVertical size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              {t(lang, 'more')}
            </button>
          </div>
        </div>
      </div>

      {/* Sub-Panels Bottom Sheets */}
      {sheet && (
        <div className="sheet-backdrop" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />

            {sheet === 'subs' && (
              <div style={{ display: 'grid', gap: 10 }}>
                <h3 style={{ margin: 0 }}>{t(lang, 'subtitles')}</h3>
                <button
                  className="btn-primary"
                  onClick={() => {
                    setSheet('subsSearch');
                    void runSubSearch(subSearchLang);
                  }}
                  type="button"
                >
                  🔍 {t(lang, 'searchSubtitles')}
                </button>
                {extState?.subtitles?.map((s, idx) => (
                  <button
                    key={s.url}
                    className="btn-secondary"
                    onClick={() => void loadSubtitleUrl(s.url)}
                    type="button"
                  >
                    {s.label || `Stream Subtitle ${idx + 1}`}
                  </button>
                ))}
                {cues.length > 0 && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setCues([]);
                      setVttBlobUrl('');
                      setSheet(null);
                    }}
                    type="button"
                  >
                    Disattiva sottotitoli
                  </button>
                )}
                <button className="btn-secondary" onClick={() => setSheet('subsSettings')} type="button">
                  Impostazioni stile & timing
                </button>
              </div>
            )}

            {sheet === 'subsSearch' && (
              <div style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <h3 style={{ margin: 0 }}>{t(lang, 'searchSubtitles')}</h3>
                  <button onClick={() => setSheet('subs')} type="button"><X size={18} /></button>
                </div>
                <div className="chips-row" style={{ padding: 0 }}>
                  {SUB_LANGS.map((l) => (
                    <button
                      key={l.code}
                      className={`chip ${subSearchLang === l.code ? 'active' : ''}`}
                      onClick={() => {
                        setSubSearchLang(l.code);
                        void runSubSearch(l.code);
                      }}
                      type="button"
                    >
                      {l.label}
                    </button>
                  ))}
                </div>
                {subSearching ? (
                  <div style={{ color: 'var(--muted)', padding: 14 }}>Ricerca su OpenSubtitles & TheSubtitleDB…</div>
                ) : (
                  <div style={{ display: 'grid', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
                    {subResults.map((r, i) => (
                      <button
                        key={`${r.url}-${i}`}
                        className="btn-secondary"
                        style={{ justifyContent: 'space-between', textAlign: 'left' }}
                        onClick={() => void loadSubtitleUrl(r.url, r.encoding, r.lang)}
                        type="button"
                      >
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                          {r.release}
                        </span>
                        <span style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{r.source}</span>
                      </button>
                    ))}
                    {subResults.length === 0 && <div style={{ color: 'var(--muted)' }}>Nessun sottotitolo trovato.</div>}
                  </div>
                )}
              </div>
            )}

            {sheet === 'subsSettings' && (
              <div style={{ display: 'grid', gap: 12 }}>
                <h3 style={{ margin: 0 }}>Aspetto & Timing sottotitoli</h3>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Dimensione ({state.settings.subSize}px)</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => updateSettings({ subSize: Math.max(12, state.settings.subSize - 2) })} type="button">−</button>
                    <button className="btn-secondary" onClick={() => updateSettings({ subSize: Math.min(34, state.settings.subSize + 2) })} type="button">+</button>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Posizione ({state.settings.subPos}%)</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => updateSettings({ subPos: Math.max(4, state.settings.subPos - 3) })} type="button">−</button>
                    <button className="btn-secondary" onClick={() => updateSettings({ subPos: Math.min(45, state.settings.subPos + 3) })} type="button">+</button>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Timing ({subOffsetSec >= 0 ? `+${subOffsetSec.toFixed(1)}` : subOffsetSec.toFixed(1)}s)</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => setSubOffsetSec((v) => Number((v - 0.1).toFixed(1)))} type="button">−0.1s</button>
                    <button className="btn-secondary" onClick={() => setSubOffsetSec((v) => Number((v + 0.1).toFixed(1)))} type="button">+0.1s</button>
                  </div>
                </div>
                <div className="chips-row" style={{ padding: 0 }}>
                  {SUB_COLORS.map((c) => (
                    <button
                      key={c.val}
                      className={`chip ${state.settings.subColor === c.val ? 'active' : ''}`}
                      style={{ color: state.settings.subColor === c.val ? '#fff' : c.val }}
                      onClick={() => updateSettings({ subColor: c.val })}
                      type="button"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
                <button className="btn-secondary" onClick={() => updateSettings({ subBg: !state.settings.subBg })} type="button">
                  Sfondo: {state.settings.subBg ? 'Attivo' : 'Spento'}
                </button>
              </div>
            )}

            {sheet === 'episodes' && (
              <div style={{ display: 'grid', gap: 8, maxHeight: 380, overflowY: 'auto' }}>
                <h3 style={{ margin: '0 0 6px' }}>{request.isLive ? t(lang, 'channels') : t(lang, 'episodes')}</h3>
                {request.isLive
                  ? request.channels?.slice(0, 80).map((ch, idx) => (
                      <button
                        key={ch.url}
                        className="btn-secondary"
                        style={{ justifyContent: 'flex-start' }}
                        onClick={() => {
                          setSheet(null);
                          onSelectChannel(idx);
                        }}
                        type="button"
                      >
                        {ch.name}
                      </button>
                    ))
                  : request.episodes?.map((ep) => {
                      const active = ep.season === request.season && ep.number === request.episode;
                      return (
                        <button
                          key={`${ep.season}-${ep.number}`}
                          className="btn-secondary"
                          style={{
                            justifyContent: 'flex-start',
                            borderColor: active ? 'var(--accent)' : 'var(--line)'
                          }}
                          onClick={() => {
                            setSheet(null);
                            onSelectEpisode(ep.season, ep.number);
                          }}
                          type="button"
                        >
                          S{ep.season} E{ep.number} · {ep.title || `Episodio ${ep.number}`}
                        </button>
                      );
                    })}
              </div>
            )}

            {sheet === 'servers' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <h3 style={{ margin: 0 }}>{t(lang, 'servers')}</h3>
                {extState?.servers?.map((srv) => (
                  <button
                    key={srv.key}
                    className="btn-secondary"
                    style={{ borderColor: srv.active ? 'var(--accent)' : 'var(--line)' }}
                    onClick={async () => {
                      if (request.extractionId) {
                        await api.clickExtraction(request.extractionId, 'server', srv.key);
                        onToast(`Richiesto server ${srv.label}`);
                      }
                      setSheet(null);
                    }}
                    type="button"
                  >
                    {srv.label}
                  </button>
                ))}
              </div>
            )}

            {sheet === 'quality' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <h3 style={{ margin: 0 }}>{t(lang, 'quality')}</h3>
                <button
                  className="btn-secondary"
                  style={{ borderColor: currentLevel === -1 ? 'var(--accent)' : 'var(--line)' }}
                  onClick={() => {
                    if (hlsRef.current) hlsRef.current.currentLevel = -1;
                    setCurrentLevel(-1);
                    setSheet(null);
                  }}
                  type="button"
                >
                  Auto
                </button>
                {hlsLevels.map((l) => (
                  <button
                    key={l.idx}
                    className="btn-secondary"
                    style={{ borderColor: currentLevel === l.idx ? 'var(--accent)' : 'var(--line)' }}
                    onClick={() => {
                      if (hlsRef.current) hlsRef.current.currentLevel = l.idx;
                      setCurrentLevel(l.idx);
                      setSheet(null);
                    }}
                    type="button"
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            )}

            {sheet === 'speed' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <h3 style={{ margin: 0 }}>{t(lang, 'speed')}</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((sp) => (
                    <button
                      key={sp}
                      className={`chip ${speed === sp ? 'active' : ''}`}
                      onClick={() => {
                        setSpeed(sp);
                        if (videoRef.current) videoRef.current.playbackRate = sp;
                        setSheet(null);
                      }}
                      type="button"
                    >
                      <FastForward size={12} style={{ marginRight: 4 }} /> {sp}x
                    </button>
                  ))}
                </div>
              </div>
            )}

            {sheet === 'boost' && (
              <div style={{ display: 'grid', gap: 12 }}>
                <h3 style={{ margin: 0 }}>{t(lang, 'soundBoost')}</h3>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Volume boost (+{state.settings.volumeBoost} dB)</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => updateSettings({ volumeBoost: Math.max(0, state.settings.volumeBoost - 2) })} type="button">−</button>
                    <button className="btn-secondary" onClick={() => updateSettings({ volumeBoost: Math.min(20, state.settings.volumeBoost + 2) })} type="button">+</button>
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span>Dialog boost ({state.settings.dialogBoost})</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => updateSettings({ dialogBoost: Math.max(0, state.settings.dialogBoost - 2) })} type="button">−</button>
                    <button className="btn-secondary" onClick={() => updateSettings({ dialogBoost: Math.min(20, state.settings.dialogBoost + 2) })} type="button">+</button>
                  </div>
                </div>
              </div>
            )}

            {sheet === 'more' && (
              <div style={{ display: 'grid', gap: 8 }}>
                <h3 style={{ margin: '0 0 4px' }}>{t(lang, 'more')}</h3>
                <button className="btn-secondary" onClick={() => setSheet('boost')} type="button">
                  <Volume2 size={16} /> {t(lang, 'soundBoost')}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    const order: Array<'contain' | 'cover' | 'fill'> = ['contain', 'cover', 'fill'];
                    const next = order[(order.indexOf(zoom) + 1) % order.length];
                    setZoom(next);
                    onToast(`Zoom: ${next === 'contain' ? 'Fit' : next === 'cover' ? 'Crop' : 'Stretch'}`);
                  }}
                  type="button"
                >
                  {t(lang, 'zoom')}: {zoom === 'contain' ? 'Fit' : zoom === 'cover' ? 'Crop' : 'Stretch'}
                </button>
                <button
                  className="btn-secondary"
                  onClick={() => {
                    setDebugOverlay((d) => !d);
                    setSheet(null);
                  }}
                  type="button"
                >
                  {t(lang, 'debugOverlay')}: {debugOverlay ? 'ON' : 'OFF'}
                </button>
                {!request.isLive && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      if (videoRef.current) videoRef.current.currentTime = 0;
                      setSheet(null);
                    }}
                    type="button"
                  >
                    Ricomincia dall'inizio
                  </button>
                )}
                {!request.isLive && (
                  <a
                    className="btn-secondary"
                    href={`${request.streamUrl}${request.streamUrl.includes('?') ? '&' : '?'}download=${encodeURIComponent(request.title + '.mp4')}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{ textDecoration: 'none' }}
                  >
                    <Download size={16} /> {t(lang, 'download')}
                  </a>
                )}
                {request.pageUrl && (
                  <button
                    className="btn-secondary"
                    onClick={() => {
                      setSheet(null);
                      onSwitchToSite();
                    }}
                    type="button"
                  >
                    {t(lang, 'useSitePlayer')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
