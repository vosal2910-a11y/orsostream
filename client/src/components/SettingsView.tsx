import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, RefreshCw, Trash2, Upload } from 'lucide-react';
import { api, type SourceItem, type UpstreamStatus } from '../api';
import { t, type UiLang } from '../i18n';
import { useStore } from '../store/appStore';

interface SettingsViewProps {
  onClose: () => void;
  onToast: (msg: string) => void;
  onDataChanged: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onClose, onToast, onDataChanged }) => {
  const {
    state,
    updateSettings,
    clearHistory,
    clearIptvHistory,
    clearFavorites,
    clearMyList,
    exportBackup,
    importBackup
  } = useStore();
  const lang = state.settings.uiLang;

  const [upstream, setUpstream] = useState<UpstreamStatus | null>(null);
  const [checkingUp, setCheckingUp] = useState(false);
  const [defaultIndex, setDefaultIndex] = useState('');
  const [indexes, setIndexes] = useState<string[]>([]);
  const [sources, setSources] = useState<SourceItem[]>([]);
  const [listings, setListings] = useState<Record<string, SourceItem[]>>({});
  const [newIndexUrl, setNewIndexUrl] = useState('');
  const [aioInput, setAioInput] = useState(state.settings.aioUrl);
  const [versionTaps, setVersionTaps] = useState(0);

  // Tracker modals
  const [simklPin, setSimklPin] = useState<{ user_code: string; device_code: string; verification_uri: string } | null>(null);
  const [ppPin, setPpPin] = useState<{ user_code: string; device_code: string; verification_uri: string } | null>(null);

  const loadSourcesAndUpstream = async () => {
    const [src, up] = await Promise.all([api.sources(), api.upstreamStatus()]);
    setDefaultIndex(src.defaultIndex);
    setIndexes(src.indexes);
    setSources(src.sources);
    setListings(src.indexListings);
    setUpstream(up);
  };

  useEffect(() => {
    void loadSourcesAndUpstream();
  }, []);

  const isAdded = (url: string) => sources.some((s) => s.url === url);

  const handleVersionTap = () => {
    const next = versionTaps + 1;
    if (next >= 10) {
      setVersionTaps(0);
      const nextVal = !state.settings.adultPerm;
      updateSettings({ adultPerm: nextVal });
      onToast(nextVal ? '18+ sbloccato permanentemente' : '18+ disattivato');
    } else {
      setVersionTaps(next);
      if (next >= 5) onToast(`Ancora ${10 - next} tocchi per 18+`);
    }
  };

  const connectSimkl = async () => {
    const c = await api.simklNewCode();
    setSimklPin(c);
    const timer = window.setInterval(async () => {
      const res = await api.simklCheck(c.device_code);
      if (res.status === 200 && res.data.access_token) {
        clearInterval(timer);
        updateSettings({ simklToken: res.data.access_token });
        setSimklPin(null);
        onToast('Simkl connesso!');
      } else if (res.data.error === 'expired_token') {
        clearInterval(timer);
        setSimklPin(null);
      }
    }, (c.interval || 5) * 1000);
  };

  const connectPunchPlay = async () => {
    const c = await api.punchPlayNewCode();
    setPpPin(c);
    const timer = window.setInterval(async () => {
      const res = await api.punchPlayCheck(c.device_code);
      if (res.status === 200 && res.data.access_token) {
        clearInterval(timer);
        updateSettings({ punchPlayToken: res.data.access_token });
        setPpPin(null);
        onToast('PunchPlay connesso!');
      } else if (res.data.error === 'expired') {
        clearInterval(timer);
        setPpPin(null);
      }
    }, 5000);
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
          gap: 12,
          borderBottom: '1px solid var(--line)'
        }}
      >
        <button className="icon-pill" onClick={onClose} type="button">
          <ArrowLeft size={18} />
        </button>
        <h2 style={{ margin: 0 }}>{t(lang, 'settings')}</h2>
      </div>

      {/* Upstream Sync & Auto-Update */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        {t(lang, 'upstreamSync')} (AnantPlay/android)
      </div>
      <div className="settings-group">
        <div className="settings-row">
          <div>
            <div style={{ fontWeight: 700 }}>Versione upstream tracciata</div>
            <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
              {upstream?.trackedTag || 'v2.32.0'} · Ultimo rilascio: {upstream?.latestUpstreamTag || 'v2.32.0'}
            </div>
          </div>
          {upstream?.hasNewUpstreamRelease ? (
            <span style={{ color: 'var(--accent)', fontWeight: 700, fontSize: '0.8rem' }}>Nuova!</span>
          ) : (
            <CheckCircle2 size={18} color="#3ddc84" />
          )}
        </div>
        <div className="settings-row">
          <div>
            <div style={{ fontWeight: 600 }}>Script siti (frame.js, roles.js…)</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
              {upstream?.scriptsReady ? 'Sincronizzati live ogni 6h' : 'In sincronizzazione…'}
            </div>
          </div>
          <button
            className="btn-secondary"
            style={{ padding: '7px 12px', fontSize: '0.8rem' }}
            disabled={checkingUp}
            onClick={async () => {
              setCheckingUp(true);
              try {
                const st = await api.checkUpstream();
                await api.refreshSources();
                setUpstream(st);
                onDataChanged();
                onToast('Fonti, script e stato upstream aggiornati');
              } finally {
                setCheckingUp(false);
              }
            }}
            type="button"
          >
            <RefreshCw size={14} /> {checkingUp ? '…' : t(lang, 'syncNow')}
          </button>
        </div>
        {upstream?.releaseNotes && (
          <div style={{ padding: '10px 16px', fontSize: '0.76rem', color: 'var(--muted)', whiteSpace: 'pre-wrap', borderTop: '1px solid var(--line)' }}>
            {upstream.releaseNotes.slice(0, 600)}
          </div>
        )}
      </div>

      {/* Sources */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        {t(lang, 'sources')}
      </div>
      <div className="settings-group">
        {!indexes.includes(defaultIndex) && defaultIndex && (
          <div className="settings-row">
            <div>
              <div style={{ fontWeight: 700 }}>AnantPlay index</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>Siti, IPTV, Sport e Title links ufficiali</div>
            </div>
            <button
              className="btn-primary"
              style={{ padding: '8px 12px', fontSize: '0.82rem' }}
              onClick={async () => {
                await api.addIndex(defaultIndex, true);
                await loadSourcesAndUpstream();
                onDataChanged();
                onToast('AnantPlay index attivato');
              }}
              type="button"
            >
              Attiva
            </button>
          </div>
        )}

        {indexes.map((idxUrl) => (
          <div key={idxUrl} style={{ borderBottom: '1px solid var(--line)', padding: '12px 16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                {idxUrl === defaultIndex ? 'AnantPlay index' : idxUrl}
              </div>
              <button
                style={{ color: '#ff6b6b', fontSize: '0.8rem' }}
                onClick={async () => {
                  await api.removeIndex(idxUrl);
                  await loadSourcesAndUpstream();
                  onDataChanged();
                }}
                type="button"
              >
                Rimuovi
              </button>
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {(listings[idxUrl] || [])
                .filter((s) => !s.adult)
                .map((s) => {
                  const active = isAdded(s.url);
                  return (
                    <div key={s.url} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>{s.name}</div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--muted)' }}>{s.type} · {s.description}</div>
                      </div>
                      <button
                        className={`ios-switch ${active ? 'on' : ''}`}
                        onClick={async () => {
                          if (active) await api.removeSource(s.url);
                          else await api.addSource(s);
                          await loadSourcesAndUpstream();
                          onDataChanged();
                        }}
                        type="button"
                      />
                    </div>
                  );
                })}
            </div>
          </div>
        ))}

        <div style={{ padding: '12px 16px', display: 'flex', gap: 8 }}>
          <input
            className="ios-input"
            placeholder="Aggiungi URL index.json…"
            value={newIndexUrl}
            onChange={(e) => setNewIndexUrl(e.target.value)}
          />
          <button
            className="btn-secondary"
            onClick={async () => {
              if (!newIndexUrl.trim()) return;
              await api.addIndex(newIndexUrl.trim(), true);
              setNewIndexUrl('');
              await loadSourcesAndUpstream();
              onDataChanged();
            }}
            type="button"
          >
            Aggiungi
          </button>
        </div>
      </div>

      {/* General & Region & AIOMetadata */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        Lingua, Paese & AIOMetadata
      </div>
      <div className="settings-group">
        <div className="settings-row">
          <span>Lingua App</span>
          <select
            className="ios-input"
            style={{ width: 'auto' }}
            value={state.settings.uiLang}
            onChange={(e) => updateSettings({ uiLang: e.target.value as UiLang })}
          >
            <option value="it">Italiano</option>
            <option value="en">English</option>
            <option value="es">Español</option>
            <option value="pt">Português</option>
            <option value="de">Deutsch</option>
            <option value="hi">हिन्दी</option>
            <option value="id">Indonesia</option>
            <option value="ar">العربية</option>
          </select>
        </div>
        <div className="settings-row">
          <span>Paese catalogo (ISO)</span>
          <input
            className="ios-input"
            style={{ width: 90, textAlign: 'center' }}
            value={state.settings.region}
            maxLength={2}
            onChange={(e) => updateSettings({ region: e.target.value.toUpperCase() })}
          />
        </div>
        <div style={{ padding: '12px 16px', display: 'grid', gap: 8 }}>
          <div style={{ fontSize: '0.86rem', fontWeight: 600 }}>AIOMetadata URL (opzionale)</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              className="ios-input"
              placeholder="https://aiometadata.../stremio/<uuid>"
              value={aioInput}
              onChange={(e) => setAioInput(e.target.value)}
            />
            <button
              className="btn-secondary"
              onClick={() => {
                const clean = aioInput.trim().replace(/^stremio:\/\//i, 'https://').replace(/\/(manifest\.json|configure)$/, '');
                updateSettings({ aioUrl: clean });
                setAioInput(clean);
                onDataChanged();
                onToast('AIOMetadata salvato');
              }}
              type="button"
            >
              Salva
            </button>
          </div>
        </div>
      </div>

      {/* Player & Sites */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        OrsoPlayer & Siti
      </div>
      <div className="settings-group">
        <div className="settings-row">
          <div>
            <div style={{ fontWeight: 600 }}>OrsoPlayer nativo</div>
            <div style={{ fontSize: '0.75rem', color: 'var(--muted)' }}>Estrai stream HLS e usa il player iOS</div>
          </div>
          <button
            className={`ios-switch ${state.settings.orsoPlayer ? 'on' : ''}`}
            onClick={() => updateSettings({ orsoPlayer: !state.settings.orsoPlayer })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Gesture touch (Luminosità / Volume)</span>
          <button
            className={`ios-switch ${state.settings.swipeGestures ? 'on' : ''}`}
            onClick={() => updateSettings({ swipeGestures: !state.settings.swipeGestures })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Salta intro automaticamente</span>
          <button
            className={`ios-switch ${state.settings.autoSkipIntro ? 'on' : ''}`}
            onClick={() => updateSettings({ autoSkipIntro: !state.settings.autoSkipIntro })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Ad Block (HaGeZi DNS)</span>
          <button
            className={`ios-switch ${state.settings.adBlock ? 'on' : ''}`}
            onClick={() => updateSettings({ adBlock: !state.settings.adBlock })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Light pages (salta GIF & animazioni)</span>
          <button
            className={`ios-switch ${state.settings.lightPages ? 'on' : ''}`}
            onClick={() => updateSettings({ lightPages: !state.settings.lightPages })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Gattini schermata caricamento</span>
          <button
            className={`ios-switch ${state.settings.loadingCats ? 'on' : ''}`}
            onClick={() => updateSettings({ loadingCats: !state.settings.loadingCats })}
            type="button"
          />
        </div>
        <div className="settings-row">
          <span>Nascondi canali IPTV offline</span>
          <button
            className={`ios-switch ${state.settings.hideOfflineIptv ? 'on' : ''}`}
            onClick={() => updateSettings({ hideOfflineIptv: !state.settings.hideOfflineIptv })}
            type="button"
          />
        </div>
      </div>

      {/* Watch Trackers */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        Watch Trackers
      </div>
      <div className="settings-group">
        <div className="settings-row">
          <div>
            <div style={{ fontWeight: 600 }}>Simkl</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{state.settings.simklToken ? 'Connesso' : 'Non connesso'}</div>
          </div>
          {state.settings.simklToken ? (
            <button className="btn-secondary" onClick={() => updateSettings({ simklToken: '' })} type="button">Disconnetti</button>
          ) : (
            <button className="btn-primary" style={{ padding: '7px 14px', fontSize: '0.82rem' }} onClick={() => void connectSimkl()} type="button">Connetti</button>
          )}
        </div>
        <div className="settings-row">
          <div>
            <div style={{ fontWeight: 600 }}>PunchPlay</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>{state.settings.punchPlayToken ? 'Connesso' : 'Non connesso'}</div>
          </div>
          {state.settings.punchPlayToken ? (
            <button className="btn-secondary" onClick={() => updateSettings({ punchPlayToken: '' })} type="button">Disconnetti</button>
          ) : (
            <button className="btn-primary" style={{ padding: '7px 14px', fontSize: '0.82rem' }} onClick={() => void connectPunchPlay()} type="button">Connetti</button>
          )}
        </div>
      </div>

      {/* Your Data & Backup */}
      <div style={{ padding: '14px 14px 4px', fontSize: '0.8rem', color: 'var(--muted)', fontWeight: 700, textTransform: 'uppercase' }}>
        {t(lang, 'yourData')}
      </div>
      <div className="settings-group">
        <button
          className="settings-row"
          style={{ width: '100%' }}
          onClick={() => {
            const blob = new Blob([exportBackup()], { type: 'application/json' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `orso-stream-backup-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
          }}
          type="button"
        >
          <span>{t(lang, 'exportBackup')}</span>
          <Download size={16} />
        </button>
        <label className="settings-row" style={{ cursor: 'pointer' }}>
          <span>{t(lang, 'importBackup')}</span>
          <Upload size={16} />
          <input
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              void f.text().then((txt) => {
                const ok = importBackup(txt);
                onToast(ok ? 'Backup importato!' : 'File backup non valido');
              });
            }}
          />
        </label>
        <button className="settings-row" style={{ width: '100%', color: '#ff8080' }} onClick={() => { clearHistory(); onToast('Cronologia cancellata'); }} type="button">
          <span>{t(lang, 'clearHistory')} ({state.history.length})</span>
          <Trash2 size={16} />
        </button>
        <button className="settings-row" style={{ width: '100%', color: '#ff8080' }} onClick={() => { clearIptvHistory(); onToast('Cronologia IPTV cancellata'); }} type="button">
          <span>Cancella cronologia IPTV ({state.iptvHistory.length})</span>
          <Trash2 size={16} />
        </button>
        <button className="settings-row" style={{ width: '100%', color: '#ff8080' }} onClick={() => { clearFavorites(); onToast('Preferiti cancellati'); }} type="button">
          <span>{t(lang, 'clearFavorites')} ({state.favSites.length})</span>
          <Trash2 size={16} />
        </button>
        <button className="settings-row" style={{ width: '100%', color: '#ff8080' }} onClick={() => { clearMyList(); onToast('Lista cancellata'); }} type="button">
          <span>{t(lang, 'clearMyList')} ({state.myList.length})</span>
          <Trash2 size={16} />
        </button>
      </div>

      {/* About / Version (10 taps toggles 18+) */}
      <div className="settings-group" style={{ marginBottom: 30 }}>
        <button className="settings-row" style={{ width: '100%', textAlign: 'left' }} onClick={handleVersionTap} type="button">
          <div>
            <div style={{ fontWeight: 700 }}>Orso Stream v1.0.0</div>
            <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
              Basato su AnantPlay {upstream?.trackedTag || 'v2.32.0'} · Tocca 10 volte per modalità 18+
            </div>
          </div>
        </button>
      </div>

      {simklPin && (
        <div className="sheet-backdrop" onClick={() => setSimklPin(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>Connetti Simkl</h3>
            <p style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
              Apri <a href={simklPin.verification_uri} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{simklPin.verification_uri}</a> e inserisci il codice:
            </p>
            <div style={{ fontSize: '2rem', fontWeight: 900, letterSpacing: 4, textAlign: 'center', padding: 16, background: 'var(--card2)', borderRadius: 12 }}>
              {simklPin.user_code}
            </div>
          </div>
        </div>
      )}

      {ppPin && (
        <div className="sheet-backdrop" onClick={() => setPpPin(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3>Connetti PunchPlay</h3>
            <p style={{ color: 'var(--muted)', fontSize: '0.88rem' }}>
              Apri <a href={ppPin.verification_uri} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>{ppPin.verification_uri}</a> e inserisci il codice:
            </p>
            <div style={{ fontSize: '2rem', fontWeight: 900, letterSpacing: 4, textAlign: 'center', padding: 16, background: 'var(--card2)', borderRadius: 12 }}>
              {ppPin.user_code}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
