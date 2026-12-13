import React, { useEffect, useState } from 'react';
import { Lock, Plus } from 'lucide-react';
import { api } from '../api';
import { useStore } from '../store/appStore';
import type { ChannelItem, PlayRequest, SiteEntry, TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface MatureViewProps {
  onOpenSite: (site: SiteEntry) => void;
  onOpenTitle: (title: TitleItem) => void;
  onPlay: (req: PlayRequest) => void;
  onLock: () => void;
  onToast: (msg: string) => void;
}

export const MatureView: React.FC<MatureViewProps> = ({
  onOpenSite,
  onOpenTitle,
  onPlay,
  onLock,
  onToast
}) => {
  const { state, addCustomSite, recordIptvHistory } = useStore();
  const [subTab, setSubTab] = useState<'live' | 'movies' | 'series'>('live');
  const [adultSites, setAdultSites] = useState<SiteEntry[]>([]);
  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [eroticMovies, setEroticMovies] = useState<TitleItem[]>([]);
  const [eroticSeries, setEroticSeries] = useState<TitleItem[]>([]);
  const [showAdd, setShowAdd] = useState(false);
  const [urlInput, setUrlInput] = useState('');

  useEffect(() => {
    void (async () => {
      const [sitesRes, iptvRes, em, es] = await Promise.all([
        api.sites(),
        api.iptvChannels(true, true),
        api.catalogList('movie', 'brand=erotic/movie', state.settings.region),
        api.catalogList('series', 'brand=erotic/series', state.settings.region)
      ]);
      setAdultSites([...state.adultCustomSites, ...(sitesRes.rows.Adult || [])]);
      setChannels(iptvRes.channels.filter((c) => c.adult));
      setEroticMovies(em.items);
      setEroticSeries(es.items);
    })();
  }, [state.adultCustomSites.length]);

  const playChannel = async (ch: ChannelItem) => {
    try {
      recordIptvHistory(ch);
      const res = await api.iptvResolve(ch.url, ch.ua, ch.ref);
      onPlay({
        streamUrl: res.proxiedUrl,
        directUrl: res.directUrl,
        title: ch.name,
        poster: ch.logo,
        isLive: true,
        channels
      });
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px 4px' }}>
        <div className="chips-row" style={{ padding: 0 }}>
          <button className={`chip ${subTab === 'live' ? 'active' : ''}`} onClick={() => setSubTab('live')} type="button">
            Live & Videos
          </button>
          <button className={`chip ${subTab === 'movies' ? 'active' : ''}`} onClick={() => setSubTab('movies')} type="button">
            Movies
          </button>
          <button className={`chip ${subTab === 'series' ? 'active' : ''}`} onClick={() => setSubTab('series')} type="button">
            Series
          </button>
        </div>
        <button className="btn-secondary" style={{ padding: '7px 12px', fontSize: '0.78rem' }} onClick={onLock} type="button">
          <Lock size={14} /> Lock 18+
        </button>
      </div>

      {subTab === 'live' && (
        <div>
          <section className="section">
            <div className="section-head">
              <h3 className="section-title">18+ Sites</h3>
              <button className="section-more" onClick={() => setShowAdd(true)} type="button">
                <Plus size={15} /> Aggiungi
              </button>
            </div>
            <div className="h-scroll">
              {adultSites.map((s) => (
                <button key={s.url} className="site-pill" onClick={() => onOpenSite(s)} type="button">
                  <div className="site-pill-name">{s.name}</div>
                  <div className="site-pill-tags">{s.tags || '18+'}</div>
                </button>
              ))}
            </div>
          </section>

          <section className="section">
            <div className="section-head">
              <h3 className="section-title">18+ Live & Videos ({channels.length})</h3>
            </div>
            {channels.length === 0 ? (
              <div style={{ padding: '20px 14px', color: 'var(--muted)', fontSize: '0.88rem' }}>
                Nessuna fonte 18+ attiva. Attiva "Mature" in Impostazioni → Fonti.
              </div>
            ) : (
              <div style={{ padding: '0 14px', display: 'grid', gap: 8 }}>
                {channels.slice(0, 120).map((ch) => (
                  <button
                    key={ch.url}
                    onClick={() => void playChannel(ch)}
                    style={{
                      background: 'var(--card)',
                      border: '1px solid var(--line)',
                      borderRadius: 12,
                      padding: '10px 12px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      textAlign: 'left'
                    }}
                    type="button"
                  >
                    {ch.logo && <img src={ch.logo} alt="" style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'cover' }} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ch.name}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>{ch.group || ch.source}</div>
                    </div>
                    <span>▶</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'movies' && (
        <div className="poster-grid">
          {eroticMovies.map((item) => (
            <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
          ))}
        </div>
      )}

      {subTab === 'series' && (
        <div className="poster-grid">
          {eroticSeries.map((item) => (
            <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
          ))}
        </div>
      )}

      {showAdd && (
        <div className="sheet-backdrop" onClick={() => setShowAdd(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3 style={{ margin: '0 0 10px' }}>Aggiungi sito 18+</h3>
            <input
              className="ios-input"
              placeholder="https://..."
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
              <button
                className="btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  if (urlInput.trim()) {
                    addCustomSite(urlInput.trim(), true);
                    setUrlInput('');
                    setShowAdd(false);
                  }
                }}
                type="button"
              >
                Aggiungi
              </button>
              <button className="btn-secondary" onClick={() => setShowAdd(false)} type="button">
                Annulla
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
