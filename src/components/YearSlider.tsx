import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store.ts';
import { MAX_YEAR, PIVOT_YEAR, SLIDER_MAX, TICKS, eraLabel, formatYear, parseYear, posToYear, stepYear, yearToPos } from '../lib/year.ts';

const SPEEDS = [1, 10, 50, 250, 1000];

const tickLabel = (y: number) =>
  y <= -10000 ? `${Math.abs(y) / 1000}k BCE` : y < 0 ? `${Math.abs(y)} BCE` : y === 1 ? '1 CE' : `${y}`;

const pct = (y: number) => `${(yearToPos(y) / SLIDER_MAX) * 100}%`;

export default function YearSlider() {
  const year = useStore((s) => s.year);
  const playing = useStore((s) => s.playing);
  const speed = useStore((s) => s.speed);
  const { setYear, setPlaying, setSpeed } = useStore.getState();
  const [draft, setDraft] = useState<string | null>(null);
  const yearRef = useRef(year);
  yearRef.current = year;

  // Playback: advance `speed` years per second.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const tick = (now: number) => {
      acc += ((now - last) / 1000) * speed;
      last = now;
      const whole = Math.trunc(acc);
      if (whole >= 1) {
        acc -= whole;
        const next = stepYear(yearRef.current, whole);
        setYear(next);
        if (next >= MAX_YEAR) {
          setPlaying(false);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, setYear, setPlaying]);

  const commitDraft = () => {
    if (draft !== null) {
      const y = parseYear(draft);
      if (y !== null) setYear(y === 0 ? 1 : y);
    }
    setDraft(null);
  };

  return (
    <div className="slider-panel">
      <div className="slider-top">
        <div className="seg" role="group" aria-label="Step back">
          {[-100, -10, -1].map((d) => (
            <button key={d} onClick={() => setYear(stepYear(year, d))} title={`Back ${-d} year${d === -1 ? '' : 's'}`}>{d}</button>
          ))}
        </div>
        <div className="year-display">
          <input
            className="year-input"
            value={draft ?? formatYear(year)}
            onFocus={(e) => {
              setDraft(year < 0 ? `${-year} BCE` : String(year));
              requestAnimationFrame(() => e.target.select());
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); }
            }}
            aria-label="Year"
            title="Type a year, e.g. 500 BCE or 1453"
          />
          <div className="era">{eraLabel(year)}</div>
        </div>
        <div className="seg" role="group" aria-label="Step forward">
          {[1, 10, 100].map((d) => (
            <button key={d} onClick={() => setYear(stepYear(year, d))} title={`Forward ${d} year${d === 1 ? '' : 's'}`}>+{d}</button>
          ))}
        </div>
        <div className="play">
          <button className={`play-btn ${playing ? 'on' : ''}`} onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><rect x="3" y="2" width="3.5" height="12" rx="1" /><rect x="9.5" y="2" width="3.5" height="12" rx="1" /></svg>
            ) : (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M4 2.5v11a.5.5 0 0 0 .77.42l8.5-5.5a.5.5 0 0 0 0-.84l-8.5-5.5A.5.5 0 0 0 4 2.5z" /></svg>
            )}
          </button>
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">
            {SPEEDS.map((s) => <option key={s} value={s}>{s} yr/s</option>)}
          </select>
        </div>
      </div>
      <div className="range-wrap">
        <div className="deep-time" style={{ width: pct(PIVOT_YEAR) }} title="Deep prehistory, compressed scale: peoples and cultures only, no states" />
        <input
          type="range"
          min={0}
          max={SLIDER_MAX}
          step={0.1}
          value={yearToPos(year)}
          style={{ '--fill': pct(year) } as React.CSSProperties}
          onChange={(e) => {
            const y = posToYear(Number(e.target.value));
            setYear(y === 0 ? 1 : y);
          }}
          aria-label="Year slider"
        />
        <div className="ticks">
          {TICKS.map((t) => (
            <button key={t} className="tick" style={{ left: pct(t) }} onClick={() => setYear(t)}>
              {tickLabel(t)}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
