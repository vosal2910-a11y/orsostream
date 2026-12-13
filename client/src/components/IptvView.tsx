import React, { useEffect, useMemo, useState } from 'react';
import { Pin, Plus, RefreshCw, Search, ShieldCheck, Star } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { ChannelItem, PlayRequest } from '../types';

interface IptvViewProps {
  onPlay: (req: PlayRequest) => void;
  onToast: (msg: string) => void;
}

export const IptvView: React.FC<IptvViewProps> = ({ onPlay, onToast }) => {
  const { state, adultActive, isFavChannel, toggleFavChannel, recordIptvHistory, togglePinIptv } = useStore();
  const lang = state.settings.uiLang;

  const [channels, setChannels] = useState<ChannelItem[]>([]);
  const [hiddenCount, setHiddenCount] = useState(0);
  const [sweep, setSweep] = useState({ sweeping: false, done: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [selectedCat, setSelectedCat] = useState('All');
  const [selectedCountry, setSelectedCountry] = useState('All');
  const [selectedLang, setSelectedLang] = useState('All');

  const [showAddSheet, setShowAddSheet] = useState(false);
  const [addMode, setAddMode] = useState<'m3u' | 'xtream' | 'stalker'>('m3u');
  const [plName, setPlName] = useState('');
  const [plUrl, setPlUrl] = useState('');
  const [xtServer, setXtServer] = useState('');
  const [xtUser, setXtUser] = useState('');
  const [xtPass, setXtPass] = useState('');
  const [stPortal, setStPortal] = useState('');
  const [stMac, setStMac] = useState('');

  const [showOfflineModal, setShowOfflineModal] = useState(false);
  const [offlineChannels, setOfflineChannels] = useState<ChannelItem[]>([]);

  const loadChannels = async () => {
    setLoading(true);
    try {
      const res = await api.iptvChannels(adultActive, state.settings.hideOfflineIptv);
      setChannels(res.channels);
      setHiddenCount(res.hiddenCount);
      setSweep(res.sweep);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadChannels();
  }, [adultActive, state.settings.hideOfflineIptv]);

  const categories = useMemo(() => {
    const s = new Set<string>();
    for (const c of channels) {
      for (const cat of c.cats) s.add(cat);
    }
    return ['All', ...[...s].sort((a, b) => a.localeCompare(b)).slice(0, 35)];
  }, [channels]);

  const countries = useMemo(() => {
    const s = new Set<string>();
    for (const c of channels) if (c.country) s.add(c.country);
    return ['All', ...[...s].sort()];
  }, [channels]);

  const channelLangs = useMemo(() => {
    const s = new Set<string>();
    for (const c of channels) for (const l of c.langs) s.add(l);
    return ['All', ...[...s].sort().slice(0, 30)];
  }, [channels]);

  const filtered = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return channels.filter((c) => {
      if (selectedCat !== 'All' && !c.cats.includes(selectedCat)) return false;
      if (selectedCountry !== 'All' && c.country !== selectedCountry) return false;
      if (selectedLang !== 'All' && !c.langs.includes(selectedLang)) return false;
      if (q && !c.name.toLowerCase().includes(q) && !c.group.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [channels, filterText, selectedCat, selectedCountry, selectedLang]);

  const favList = useMemo(() => channels.filter((c) => isFavChannel(c.url)), [channels, state.favChannels]);

  const playChannel = async (ch: ChannelItem) => {
    try {
      recordIptvHistory(ch);
      void api.iptvPlayed(ch.url);
      const res = await api.iptvResolve(ch.url, ch.ua, ch.ref);
      onPlay({
        streamUrl: res.proxiedUrl,
        directUrl: res.directUrl,
        title: ch.name,
        subtitle: ch.group || ch.source,
        poster: ch.logo,
        isLive: true,
        channels: filtered
      });
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const handleAddSubmit = async () => {
    try {
      if (addMode === 'm3u') {
        const res = await api.iptvAddPlaylist(plUrl, plName);
        onToast(`Aggiunti ${res.count} canali`);
      } else if (addMode === 'xtream') {
        const res = await api.iptvAddXtream(xtServer, xtUser, xtPass, plName);
        onToast(`Xtream connesso: ${res.count} canali`);
      } else {
        const res = await api.iptvAddStalker(stPortal, stMac, plName);
        onToast(`Stalker connesso: ${res.count} canali`);
      }
      setShowAddSheet(false);
      await loadChannels();
    } catch (e) {
      onToast((e as Error).message);
    }
  };

  const isPinned = state.iptvPins.some(
    (p) => p.country === selectedCountry && p.category === selectedCat && p.language === selectedLang
  );

  return (
    <div style={{ paddingBottom: 20 }}>
      {/* Top Action Bar */}
      <div style={{ padding: '10px 14px', display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search size={15} style={{ position: 'absolute', left: 11, color: 'var(--muted)' }} />
          <input
            className="ios-input"
            style={{ padding: '9px 12px 9px 32px', fontSize: '0.88rem' }}
            placeholder="Filtra canali per nome…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
        </div>
        <button className="btn-primary" style={{ padding: '9px 13px', fontSize: '0.82rem' }} onClick={() => setShowAddSheet(true)} type="button">
          <Plus size={15} /> {t(lang, 'addPlaylist')}
        </button>
      </div>

      {/* Sweep / Offline status */}
      <div style={{ padding: '0 14px 6px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <button
          className="chip"
          onClick={async () => {
            const p = await api.iptvSweep(true);
            setSweep(p);
            onToast('Verifica canali avviata in background');
          }}
          type="button"
        >
          <ShieldCheck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
          {sweep.sweeping ? `Verifica: ${sweep.done}/${sweep.total}` : 'Verifica canali'}
        </button>
        {hiddenCount > 0 && (
          <button
            className="chip"
            onClick={async () => {
              const res = await api.iptvHidden(adultActive);
              setOfflineChannels(res.channels);
              setShowOfflineModal(true);
            }}
            type="button"
          >
            {t(lang, 'showOffline')} ({hiddenCount})
          </button>
        )}
        {(selectedCat !== 'All' || selectedCountry !== 'All' || selectedLang !== 'All') && (
          <button
            className={`chip ${isPinned ? 'active' : ''}`}
            onClick={() => {
              const added = togglePinIptv({ country: selectedCountry, category: selectedCat, language: selectedLang });
              onToast(added ? 'Filtro fissato in alto' : 'Filtro rimosso');
            }}
            type="button"
          >
            <Pin size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            {isPinned ? 'Fissato' : 'Fissa'}
          </button>
        )}
      </div>

      {/* Pins */}
      {state.iptvPins.length > 0 && (
        <div className="chips-row">
          {state.iptvPins.map((p, i) => (
            <button
              key={i}
              className="chip"
              style={{ borderColor: 'var(--accent)' }}
              onClick={() => {
                setSelectedCountry(p.country);
                setSelectedCat(p.category);
                setSelectedLang(p.language);
              }}
              type="button"
            >
              📌 {[p.country, p.category, p.language].filter((x) => x !== 'All').join(' · ') || 'All'}
            </button>
          ))}
        </div>
      )}

      {/* History & Favorites */}
      {state.iptvHistory.length > 0 && (
        <section className="section" style={{ marginTop: 10 }}>
          <div className="section-head">
            <h3 className="section-title">{t(lang, 'continueWatching')}</h3>
          </div>
          <div className="h-scroll">
            {state.iptvHistory.map((ch) => (
              <button key={ch.url} className="site-pill" onClick={() => void playChannel(ch)} type="button">
                <div className="site-pill-name">{ch.name}</div>
                <div className="site-pill-tags">{ch.group || ch.source}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {favList.length > 0 && (
        <section className="section" style={{ marginTop: 10 }}>
          <div className="section-head">
            <h3 className="section-title">★ {t(lang, 'favorites')}</h3>
          </div>
          <div className="h-scroll">
            {favList.map((ch) => (
              <button key={ch.url} className="site-pill" onClick={() => void playChannel(ch)} type="button">
                <div className="site-pill-name">★ {ch.name}</div>
                <div className="site-pill-tags">{ch.group || ch.source}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Category, Country & Language Chips */}
      <div className="chips-row">
        {categories.map((c) => (
          <button key={c} className={`chip ${selectedCat === c ? 'active' : ''}`} onClick={() => setSelectedCat(c)} type="button">
            {c}
          </button>
        ))}
      </div>

      {countries.length > 1 && (
        <div className="chips-row">
          {countries.slice(0, 30).map((c) => (
            <button key={c} className={`chip ${selectedCountry === c ? 'active' : ''}`} onClick={() => setSelectedCountry(c)} type="button">
              {c === 'All' ? 'Tutti i paesi' : c}
            </button>
          ))}
        </div>
      )}

      {channelLangs.length > 1 && (
        <div className="chips-row">
          {channelLangs.map((l) => (
            <button key={l} className={`chip ${selectedLang === l ? 'active' : ''}`} onClick={() => setSelectedLang(l)} type="button">
              {l === 'All' ? 'Tutte le lingue' : l}
            </button>
          ))}
        </div>
      )}

      {/* Channel List */}
      <section className="section">
        <div className="section-head">
          <h3 className="section-title">{t(lang, 'channels')} · {filtered.length}</h3>
          <button className="section-more" onClick={() => void loadChannels()} type="button">
            <RefreshCw size={14} />
          </button>
        </div>
        {loading ? (
          <div style={{ padding: 14, color: 'var(--muted)' }}>Caricamento canali…</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '26px 14px', textAlign: 'center', color: 'var(--muted)' }}>
            Nessun canale trovato. Attiva la fonte IPTV nelle Impostazioni o aggiungi una playlist.
          </div>
        ) : (
          <div style={{ padding: '0 14px', display: 'grid', gap: 8 }}>
            {filtered.slice(0, 200).map((ch) => {
              const starred = isFavChannel(ch.url);
              return (
                <div
                  key={`${ch.url}-${ch.name}`}
                  style={{
                    background: 'var(--card)',
                    border: '1px solid var(--line)',
                    borderRadius: 12,
                    padding: '9px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10
                  }}
                >
                  <button
                    onClick={() => void playChannel(ch)}
                    style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', minWidth: 0 }}
                    type="button"
                  >
                    {ch.logo ? (
                      <img src={ch.logo} alt="" loading="lazy" style={{ width: 34, height: 34, borderRadius: 6, objectFit: 'contain', background: '#120e1a' }} />
                    ) : (
                      <div style={{ width: 34, height: 34, borderRadius: 6, background: 'var(--card2)', display: 'grid', placeItems: 'center', fontSize: 12 }}>
                        TV
                      </div>
                    )}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {ch.name}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--muted)' }}>
                        {[ch.group, ch.country, ch.source].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  </button>
                  <button
                    onClick={() => {
                      const added = toggleFavChannel(ch.url);
                      onToast(added ? `Aggiunto ★ ${ch.name}` : `Rimosso ${ch.name}`);
                    }}
                    style={{ padding: 6, color: starred ? '#ffd166' : 'var(--muted)' }}
                    type="button"
                  >
                    <Star size={18} fill={starred ? '#ffd166' : 'none'} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Add Playlist / Xtream / Stalker Sheet */}
      {showAddSheet && (
        <div className="sheet-backdrop" onClick={() => setShowAddSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3 style={{ margin: '0 0 10px' }}>Aggiungi Playlist o IPTV</h3>
            <div className="chips-row" style={{ padding: 0, marginBottom: 12 }}>
              <button className={`chip ${addMode === 'm3u' ? 'active' : ''}`} onClick={() => setAddMode('m3u')} type="button">M3U / Stream</button>
              <button className={`chip ${addMode === 'xtream' ? 'active' : ''}`} onClick={() => setAddMode('xtream')} type="button">Xtream Codes</button>
              <button className={`chip ${addMode === 'stalker' ? 'active' : ''}`} onClick={() => setAddMode('stalker')} type="button">Stalker / MAC</button>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              <input className="ios-input" placeholder="Nome (es. Sport)" value={plName} onChange={(e) => setPlName(e.target.value)} />
              {addMode === 'm3u' && (
                <input className="ios-input" placeholder="URL M3U o stream .m3u8" value={plUrl} onChange={(e) => setPlUrl(e.target.value)} />
              )}
              {addMode === 'xtream' && (
                <>
                  <input className="ios-input" placeholder="Server (http://example.com:8080)" value={xtServer} onChange={(e) => setXtServer(e.target.value)} />
                  <input className="ios-input" placeholder="Username" value={xtUser} onChange={(e) => setXtUser(e.target.value)} />
                  <input className="ios-input" type="password" placeholder="Password" value={xtPass} onChange={(e) => setXtPass(e.target.value)} />
                </>
              )}
              {addMode === 'stalker' && (
                <>
                  <input className="ios-input" placeholder="Portale (es. http://portal.example.com/c/)" value={stPortal} onChange={(e) => setStPortal(e.target.value)} />
                  <input className="ios-input" placeholder="MAC Address (00:1A:79:XX:XX:XX)" value={stMac} onChange={(e) => setStMac(e.target.value)} />
                </>
              )}
              <button className="btn-primary" onClick={() => void handleAddSubmit()} type="button">
                Aggiungi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Offline Channels Restore Sheet */}
      {showOfflineModal && (
        <div className="sheet-backdrop" onClick={() => setShowOfflineModal(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <h3 style={{ margin: 0 }}>Canali offline ({offlineChannels.length})</h3>
              <button
                className="btn-primary"
                style={{ padding: '7px 12px', fontSize: '0.78rem' }}
                onClick={async () => {
                  await api.iptvRestore();
                  setShowOfflineModal(false);
                  await loadChannels();
                  onToast('Ripristinati tutti i canali');
                }}
                type="button"
              >
                Ripristina tutti
              </button>
            </div>
            <div style={{ display: 'grid', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
              {offlineChannels.slice(0, 100).map((c) => (
                <button
                  key={c.url}
                  className="btn-secondary"
                  style={{ justifyContent: 'space-between' }}
                  onClick={async () => {
                    await api.iptvRestore(c.url);
                    setOfflineChannels((prev) => prev.filter((x) => x.url !== c.url));
                    await loadChannels();
                  }}
                  type="button"
                >
                  <span>{c.name}</span>
                  <span style={{ color: 'var(--accent)', fontSize: '0.8rem' }}>Ripristina</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
