import { useState, useEffect, useRef, FormEvent } from 'react';
import {
  Search, Copy, Check, Maximize2, Minimize2, X, Loader2, Music2,
  Play, Plus, Heart, Sparkles,
} from 'lucide-react';
import { LyricsData, Song } from '../types';
import { formatSongDisplay, parseDurationToSeconds } from '../utils/music';
import { Artwork } from './Artwork';

interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration: number;
  hasSynced: boolean;
  synced: { time: number; text: string }[];
  plain: string | null;
  source: string;
}

interface LyricsViewProps {
  song: Song | null;
  currentTime: number;
  onSeek: (seconds: number) => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onClose?: () => void;
  compact?: boolean;
  preferFullLyrics?: boolean;
  likedSongIds?: Set<string>;
  onPlaySong?: (song: Song, context?: Song[]) => void;
  onToggleLike?: (song: Song) => void;
  onAddToPlaylist?: (song: Song) => void;
  onViewArtist?: (artist: string) => void;
}

type LyricsTab = 'synced' | 'full' | 'similar';

export function LyricsView({
  song,
  currentTime,
  onSeek,
  expanded = false,
  onToggleExpand,
  onClose,
  compact = false,
  preferFullLyrics = false,
  likedSongIds,
  onPlaySong,
  onToggleLike,
  onAddToPlaylist,
  onViewArtist,
}: LyricsViewProps) {
  const [lyrics, setLyrics] = useState<LyricsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<LyricsTab>(preferFullLyrics ? 'full' : 'synced');

  const [isSearchingManual, setIsSearchingManual] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [manualLoading, setManualLoading] = useState(false);

  const [similarSongs, setSimilarSongs] = useState<Song[]>([]);
  const [similarLoading, setSimilarLoading] = useState(false);

  const [autoFollow, setAutoFollow] = useState(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLButtonElement>(null);
  const manualScrollTimerRef = useRef<any>(null);

  const display = song ? formatSongDisplay(song) : null;

  useEffect(() => {
    if (!song) {
      setLyrics(null);
      setSimilarSongs([]);
      return;
    }

    let cancelled = false;
    const { title, artist } = formatSongDisplay(song);
    const dur = song.durationSeconds || parseDurationToSeconds(song.duration);

    setLoading(true);
    setLyrics(null);
    setIsSearchingManual(false);
    setCandidates([]);
    setManualQuery(`${artist} ${title}`.trim());
    setAutoFollow(true);
    setActiveTab(preferFullLyrics ? 'full' : 'synced');

    const params = new URLSearchParams({ title, artist });
    if (dur > 0) params.set('duration', String(Math.round(dur)));

    fetch(`/api/lyrics?${params.toString()}`)
      .then((res) => res.json())
      .then((data: LyricsData) => {
        if (!cancelled) {
          setLyrics(data);
          setLoading(false);
          if (!data.synced?.length && data.plain) {
            setActiveTab('full');
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLyrics({
            found: false,
            synced: [],
            plain: null,
            trackName: title,
            artistName: artist,
            source: null,
          });
          setLoading(false);
        }
      });

    // Preload "Songs like this" so switching tabs feels instant
    setSimilarLoading(true);
    setSimilarSongs([]);
    const simParams = new URLSearchParams({ title, artist, excludeId: song.id });
    fetch(`/api/similar?${simParams.toString()}`)
      .then((res) => res.json())
      .then((d) => {
        if (!cancelled) setSimilarSongs(Array.isArray(d.items) ? d.items : []);
      })
      .catch(() => {
        if (!cancelled) setSimilarSongs([]);
      })
      .finally(() => {
        if (!cancelled) setSimilarLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [song?.id, preferFullLyrics]);

  const activeIndex = (() => {
    if (!lyrics?.synced?.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (currentTime + 0.25 >= lyrics.synced[i].time) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  })();

  useEffect(() => {
    if (activeTab !== 'synced' || !autoFollow || !activeLineRef.current || !containerRef.current) return;
    const el = activeLineRef.current;
    const container = containerRef.current;
    const targetTop = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [activeIndex, autoFollow, activeTab]);

  const handleUserScroll = () => {
    if (activeTab !== 'synced' || !lyrics?.synced?.length) return;
    setAutoFollow(false);
    if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    manualScrollTimerRef.current = setTimeout(() => {
      setAutoFollow(true);
    }, 5500);
  };

  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    };
  }, []);

  const handleManualSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    setManualLoading(true);
    try {
      const res = await fetch(`/api/lyrics/search?q=${encodeURIComponent(manualQuery.trim())}`);
      const data = await res.json();
      setCandidates(data.items || []);
    } catch {
      setCandidates([]);
    } finally {
      setManualLoading(false);
    }
  };

  const applyCandidate = (cand: LyricsCandidate) => {
    setLyrics({
      found: true,
      synced: cand.synced,
      plain: cand.plain,
      trackName: cand.trackName,
      artistName: cand.artistName,
      albumName: cand.albumName,
      source: cand.source,
    });
    setIsSearchingManual(false);
    setCandidates([]);
    setAutoFollow(true);
    if (preferFullLyrics || !cand.synced.length) setActiveTab('full');
    else setActiveTab('synced');
  };

  const getCleanFullText = (): string => {
    if (!lyrics) return '';
    const sourceText = lyrics.plain?.trim()
      ? lyrics.plain
      : lyrics.synced?.length
        ? lyrics.synced.map((l) => l.text).join('\n')
        : '';
    return sourceText
      .split('\n')
      .map((line) => line.replace(/^\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/, '').trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  const copyLyrics = () => {
    if (!lyrics || !display) return;
    const body = getCleanFullText();
    if (!body) return;
    const formatted = `${display.title} — ${display.artist}\n\n${body}`;
    navigator.clipboard?.writeText(formatted).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  if (!song || !display) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6 text-ink-muted">
        <Music2 size={28} className="mb-3 text-ink-faint" />
        <p className="text-sm font-medium text-ink">No song selected</p>
        <p className="text-xs text-ink-faint mt-1">Click any song name to see full lyrics and similar tracks.</p>
      </div>
    );
  }

  const fullLyricsText = getCleanFullText();
  const hasSynced = Boolean(lyrics?.synced?.length);
  const hasFull = Boolean(fullLyricsText);

  return (
    <div className="relative flex flex-col h-full min-h-0">
      {/* Header */}
      <div className="px-4 pt-3 pb-2.5 border-b border-line shrink-0 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-ink-faint truncate">
              {lyrics?.source ? `Lyrics · ${lyrics.source}` : 'Lyrics & similar'}
            </p>
            <p className="text-sm font-semibold text-ink truncate">{display.title}</p>
            {onViewArtist ? (
              <button
                type="button"
                onClick={() => onViewArtist(display.artist)}
                className="text-xs text-ink-muted hover:text-ink truncate block max-w-full text-left"
              >
                {display.artist}
              </button>
            ) : (
              <p className="text-xs text-ink-muted truncate">{display.artist}</p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setIsSearchingManual((v) => !v)}
              title="Find a different lyrics match"
              aria-label="Find a different lyrics match"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                isSearchingManual ? 'bg-white/10 text-ink' : 'text-ink-muted hover:text-ink hover:bg-white/[0.06]'
              }`}
            >
              <Search size={15} />
            </button>
            {hasFull && (
              <button
                type="button"
                onClick={copyLyrics}
                title="Copy formatted lyrics"
                aria-label="Copy formatted lyrics"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors"
              >
                {copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />}
              </button>
            )}
            {onToggleExpand && (
              <button
                type="button"
                onClick={onToggleExpand}
                title={expanded ? 'Exit full screen' : 'Expand lyrics'}
                aria-label={expanded ? 'Exit full screen lyrics' : 'Expand lyrics'}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors"
              >
                {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                title="Close lyrics"
                aria-label="Close lyrics"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-1 p-1 rounded-lg bg-canvas border border-line">
          {([
            { id: 'synced', label: 'Synced', disabled: !hasSynced && !loading },
            { id: 'full', label: 'Full text' },
            { id: 'similar', label: 'Songs like this' },
          ] as { id: LyricsTab; label: string; disabled?: boolean }[]).map((tab) => (
            <button
              key={tab.id}
              type="button"
              disabled={tab.disabled}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 py-1.5 px-2 rounded-md text-[11.5px] font-medium whitespace-nowrap transition-colors disabled:opacity-40 ${
                activeTab === tab.id ? 'bg-white/[0.1] text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Manual lyrics match search */}
      {isSearchingManual && (
        <div className="px-4 py-3 border-b border-line bg-surface shrink-0 space-y-2.5">
          <form onSubmit={handleManualSearch} className="flex gap-2">
            <input
              type="text"
              value={manualQuery}
              onChange={(e) => setManualQuery(e.target.value)}
              placeholder="Song title and artist"
              className="flex-1 min-w-0 bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
            />
            <button
              type="submit"
              disabled={manualLoading}
              className="px-3 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {manualLoading ? 'Searching' : 'Search'}
            </button>
          </form>
          {candidates.length > 0 && (
            <div className="max-h-48 overflow-y-auto custom-scrollbar divide-y divide-white/[0.06]">
              {candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => applyCandidate(cand)}
                  className="w-full text-left py-2 px-1.5 hover:bg-white/[0.05] rounded-md transition-colors"
                >
                  <p className="text-xs font-medium text-ink truncate">{cand.trackName}</p>
                  <p className="text-[11px] text-ink-muted truncate">
                    {cand.artistName}
                    {cand.hasSynced ? ' · Synced & full text' : ' · Full text'}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Body */}
      <div
        ref={containerRef}
        onWheel={handleUserScroll}
        onTouchMove={handleUserScroll}
        className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar px-5 ${
          expanded ? 'py-10 md:px-14' : compact ? 'py-5' : 'py-6'
        }`}
      >
        {activeTab === 'similar' ? (
          <div className={`${expanded ? 'max-w-2xl mx-auto' : ''} space-y-3`}>
            <div className="flex items-center gap-2 text-xs text-ink-muted pb-1">
              <Sparkles size={14} className="text-accent shrink-0" />
              <span>Tracks with a similar sound to <strong className="text-ink font-medium">{display.title}</strong></span>
            </div>

            {similarLoading ? (
              <div className="space-y-2 py-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-xl bg-surface/60 animate-pulse" />
                ))}
              </div>
            ) : similarSongs.length === 0 ? (
              <p className="py-12 text-center text-xs text-ink-muted">No similar songs found right now.</p>
            ) : (
              <div className="divide-y divide-white/[0.04]">
                {similarSongs.map((item) => {
                  const info = formatSongDisplay(item);
                  const liked = likedSongIds?.has(item.id) ?? false;
                  return (
                    <div
                      key={item.id}
                      className="group flex items-center gap-3 py-2.5 px-1.5 rounded-lg hover:bg-white/[0.04] transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onPlaySong?.(item, similarSongs)}
                        className="relative w-10 h-10 shrink-0"
                        aria-label={`Play ${info.title}`}
                      >
                        <Artwork src={item.thumbnail} videoId={item.id} alt={info.title} className="w-10 h-10" rounded="rounded-lg" />
                        <span className="absolute inset-0 rounded-lg bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Play size={14} className="text-white fill-white translate-x-[1px]" />
                        </span>
                      </button>
                      <div className="flex-1 min-w-0">
                        <button
                          type="button"
                          onClick={() => onPlaySong?.(item, similarSongs)}
                          className="text-[13px] font-medium text-ink hover:text-accent truncate block max-w-full text-left transition-colors"
                        >
                          {info.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => onViewArtist?.(info.artist)}
                          className="text-[11.5px] text-ink-muted hover:text-ink truncate block max-w-full text-left"
                        >
                          {info.artist}
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {onToggleLike && (
                          <button
                            type="button"
                            onClick={() => onToggleLike(item)}
                            aria-label="Like song"
                            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                              liked ? 'text-accent' : 'text-ink-faint hover:text-ink'
                            }`}
                          >
                            <Heart size={13} className={liked ? 'fill-accent' : ''} />
                          </button>
                        )}
                        {onAddToPlaylist && (
                          <button
                            type="button"
                            onClick={() => onAddToPlaylist(item)}
                            aria-label="Add to playlist"
                            className="w-7 h-7 rounded-full flex items-center justify-center text-ink-faint hover:text-ink transition-colors"
                          >
                            <Plus size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-ink-muted">
            <Loader2 size={22} className="animate-spin text-accent" />
            <p className="text-xs">Loading full song lyrics</p>
          </div>
        ) : lyrics?.instrumental ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-base font-medium text-ink">Instrumental track</p>
            <p className="text-xs text-ink-muted mt-1">This track doesn't have vocals.</p>
          </div>
        ) : activeTab === 'synced' && hasSynced && lyrics ? (
          <div className={`space-y-4 ${expanded ? 'max-w-3xl mx-auto py-8' : 'py-2'}`}>
            {lyrics.synced.map((line, i) => {
              const isCurrent = i === activeIndex;
              const isPast = activeIndex >= 0 && i < activeIndex;
              return (
                <button
                  key={`${i}-${line.time}`}
                  ref={isCurrent ? activeLineRef : undefined}
                  type="button"
                  onClick={() => {
                    onSeek(line.time);
                    setAutoFollow(true);
                  }}
                  className={`block w-full text-left transition-all duration-200 origin-left leading-snug cursor-pointer ${
                    expanded ? 'text-2xl sm:text-3xl md:text-4xl font-semibold' : 'text-[18px] font-semibold'
                  } ${
                    isCurrent
                      ? 'text-ink scale-[1.02]'
                      : isPast
                        ? 'text-ink/40 hover:text-ink/75'
                        : 'text-ink/55 hover:text-ink/85'
                  }`}
                >
                  {line.text}
                </button>
              );
            })}
            <div className="h-24" />
          </div>
        ) : hasFull ? (
          <div className={`${expanded ? 'max-w-2xl mx-auto' : ''}`}>
            <div className="flex items-center justify-between gap-2 pb-4 mb-4 border-b border-line">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-ink truncate">{display.title}</p>
                <p className="text-[11px] text-ink-muted truncate">{display.artist}</p>
              </div>
              <button
                type="button"
                onClick={copyLyrics}
                className="px-3 py-1.5 rounded-lg bg-surface hover:bg-surface-hover border border-line text-[11px] font-medium text-ink inline-flex items-center gap-1.5 shrink-0"
              >
                {copied ? <Check size={12} className="text-accent" /> : <Copy size={12} />}
                {copied ? 'Copied' : 'Copy all'}
              </button>
            </div>
            <p
              className={`whitespace-pre-line leading-relaxed text-ink/90 select-text ${
                expanded ? 'text-xl sm:text-2xl font-medium' : 'text-[15px]'
              }`}
            >
              {fullLyricsText}
            </p>
            <div className="h-16" />
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 gap-3">
            <p className="text-sm font-medium text-ink">No lyrics found automatically</p>
            <p className="text-xs text-ink-muted max-w-[240px]">
              Try searching with just the song title and artist name.
            </p>
            <button
              type="button"
              onClick={() => setIsSearchingManual(true)}
              className="mt-1 px-4 py-2 rounded-lg bg-surface hover:bg-surface-hover text-xs font-medium text-ink border border-line transition-colors"
            >
              Search lyrics
            </button>
          </div>
        )}
      </div>

      {/* Sync re-lock button when scrolled away */}
      {activeTab === 'synced' && !autoFollow && hasSynced && (
        <div className="absolute bottom-4 right-4">
          <button
            type="button"
            onClick={() => setAutoFollow(true)}
            className="px-3.5 py-2 rounded-full bg-surface hover:bg-surface-hover text-xs font-medium text-ink border border-line shadow-lg transition-colors"
          >
            Back to current line
          </button>
        </div>
      )}
    </div>
  );
}
