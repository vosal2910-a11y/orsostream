import React, { useRef } from 'react';
import type { TitleItem } from '../types';

interface PosterCardProps {
  title: TitleItem;
  progressPct?: number;
  subtitle?: string;
  onPress: () => void;
  onLongPress?: () => void;
}

export const PosterCard: React.FC<PosterCardProps> = ({
  title,
  progressPct,
  subtitle,
  onPress,
  onLongPress
}) => {
  const timerRef = useRef<number | null>(null);
  const longFired = useRef(false);

  const startPress = () => {
    longFired.current = false;
    if (!onLongPress) return;
    timerRef.current = window.setTimeout(() => {
      longFired.current = true;
      onLongPress();
    }, 480);
  };

  const cancelPress = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  return (
    <button
      className="poster-card"
      onClick={() => {
        if (!longFired.current) onPress();
      }}
      onTouchStart={startPress}
      onTouchEnd={cancelPress}
      onTouchMove={cancelPress}
      onContextMenu={(e) => {
        if (onLongPress) {
          e.preventDefault();
          onLongPress();
        }
      }}
      type="button"
    >
      <div className="poster-wrap">
        {title.poster ? (
          <img src={title.poster} alt={title.name} loading="lazy" decoding="async" />
        ) : (
          <div style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 8, fontSize: 12, color: 'var(--muted)' }}>
            {title.name}
          </div>
        )}
        {title.rating && <span className="poster-badge">★ {title.rating}</span>}
        {progressPct !== undefined && progressPct > 0 && (
          <div className="progress-strip">
            <div className="progress-fill" style={{ width: `${Math.min(100, Math.max(4, progressPct))}%` }} />
          </div>
        )}
      </div>
      <div className="poster-title">{title.name}</div>
      {(subtitle || title.year) && <div className="poster-sub">{subtitle || title.year}</div>}
    </button>
  );
};
