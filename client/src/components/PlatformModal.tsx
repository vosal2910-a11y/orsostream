import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { api } from '../api';
import { useStore } from '../store/appStore';
import type { TitleItem } from '../types';
import { PosterCard } from './PosterCard';

interface PlatformModalProps {
  platformId: string;
  platformName: string;
  color: string;
  onClose: () => void;
  onOpenTitle: (t: TitleItem) => void;
}

export const PlatformModal: React.FC<PlatformModalProps> = ({
  platformId,
  platformName,
  color,
  onClose,
  onOpenTitle
}) => {
  const { state } = useStore();
  const [brands, setBrands] = useState<Array<{ id: string; name: string; color: string; titles: TitleItem[] }>>([]);
  const [movies, setMovies] = useState<TitleItem[]>([]);
  const [series, setSeries] = useState<TitleItem[]>([]);

  useEffect(() => {
    void (async () => {
      const [br, mv, tv] = await Promise.all([
        api.brands(platformId).catch(() => ({ brands: [] })),
        api.catalogList('movie', `genre=platform:${platformId}`, state.settings.region),
        api.catalogList('series', `genre=platform:${platformId}`, state.settings.region)
      ]);
      setBrands(br.brands);
      setMovies(mv.items);
      setSeries(tv.items);
    })();
  }, [platformId]);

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
        <h2 style={{ margin: 0, color }}>{platformName}</h2>
      </div>

      {brands.map((b) => (
        <section key={b.id} className="section">
          <div className="section-head">
            <h3 className="section-title" style={{ color: b.color }}>{b.name}</h3>
          </div>
          <div className="h-scroll">
            {b.titles.slice(0, 15).map((item) => (
              <PosterCard key={item.id} title={item} onPress={() => onOpenTitle(item)} />
            ))}
          </div>
        </section>
      ))}

      {movies.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">Movies</h3>
          </div>
          <div className="poster-grid">
            {movies.map((m) => (
              <PosterCard key={m.id} title={m} onPress={() => onOpenTitle(m)} />
            ))}
          </div>
        </section>
      )}

      {series.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h3 className="section-title">TV Series</h3>
          </div>
          <div className="poster-grid">
            {series.map((s) => (
              <PosterCard key={s.id} title={s} onPress={() => onOpenTitle(s)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
