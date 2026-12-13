import React, { useEffect, useState } from 'react';
import { Calendar, Radio } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { useStore } from '../store/appStore';
import type { SiteEntry, SportsEvent } from '../types';

interface SportsViewProps {
  onOpenSite: (site: SiteEntry, customUrl?: string) => void;
}

export const SportsView: React.FC<SportsViewProps> = ({ onOpenSite }) => {
  const { state } = useStore();
  const lang = state.settings.uiLang;
  const [events, setEvents] = useState<SportsEvent[]>([]);
  const [sites, setSites] = useState<SiteEntry[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<SportsEvent | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const [sp, st] = await Promise.all([api.sports(state.settings.region), api.sites()]);
        setEvents(sp.events);
        setSites(st.rows.Sports || []);
      } finally {
        setLoading(false);
      }
    })();
  }, [state.settings.region]);

  const nowSec = Math.floor(Date.now() / 1000);

  return (
    <div style={{ paddingBottom: 20 }}>
      {sites.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">Sports Sites · {sites.length}</h3>
          </div>
          <div className="h-scroll">
            {sites.map((s) => (
              <button key={s.url} className="site-pill" onClick={() => onOpenSite(s)} type="button">
                <div className="site-pill-name">{s.name}</div>
                <div className="site-pill-tags">{s.tags || 'Live Sports'}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="section">
        <div className="section-head">
          <h3 className="section-title">{t(lang, 'sports')}</h3>
        </div>
        {loading ? (
          <div style={{ padding: '0 14px', display: 'grid', gap: 10 }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 78, borderRadius: 16 }} />
            ))}
          </div>
        ) : events.length === 0 ? (
          <div style={{ padding: '30px 18px', textAlign: 'center', color: 'var(--muted)' }}>
            Nessun evento sportivo trovato. Verifica che la fonte Sports Events sia attiva nelle Impostazioni.
          </div>
        ) : (
          <div style={{ padding: '0 14px', display: 'grid', gap: 10 }}>
            {events.map((ev, idx) => {
              const live = ev.start <= nowSec && ev.end > nowSec;
              const startStr = new Date(ev.start * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              return (
                <button
                  key={`${ev.title}-${idx}`}
                  onClick={() => setSelectedEvent(ev)}
                  style={{
                    background: 'var(--card)',
                    border: `1px solid ${live ? 'var(--accent)' : 'var(--line)'}`,
                    borderRadius: 16,
                    padding: '13px 14px',
                    textAlign: 'left',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12
                  }}
                  type="button"
                >
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    {ev.logos.map((l, i) => (
                      <img key={i} src={l} alt="" style={{ width: 28, height: 28, objectFit: 'contain', borderRadius: 6 }} />
                    ))}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem', marginBottom: 3 }}>{ev.title}</div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                      {[ev.sport, ev.league, startStr].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  {live ? (
                    <span style={{ background: 'var(--accent)', color: '#fff', padding: '4px 8px', borderRadius: 8, fontSize: '0.7rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Radio size={12} /> {t(lang, 'liveNow')}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--muted)', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: 4 }}>
                      <Calendar size={13} /> {startStr}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedEvent && (
        <div className="sheet-backdrop" onClick={() => setSelectedEvent(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            <h3 style={{ margin: '0 0 6px' }}>{selectedEvent.title}</h3>
            <div style={{ fontSize: '0.84rem', color: 'var(--muted)', marginBottom: 14 }}>
              {[selectedEvent.sport, selectedEvent.league].filter(Boolean).join(' · ')}
            </div>
            <div style={{ display: 'grid', gap: 10 }}>
              {selectedEvent.links.map((lk) => (
                <button
                  key={lk.url}
                  className="btn-primary"
                  style={{ justifyContent: 'space-between' }}
                  onClick={() => {
                    setSelectedEvent(null);
                    onOpenSite(
                      { name: lk.name, url: lk.url, mirrors: [], tagList: [], tags: '', group: '', pick: false, index: false, adult: false, key: '' },
                      lk.url
                    );
                  }}
                  type="button"
                >
                  <span>{lk.name}</span>
                  <span>▶</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
