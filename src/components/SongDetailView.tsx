import { useState, useEffect, useRef, FormEvent } from 'react';
import {
  ArrowLeft, Play, Pause, Heart, Plus, ListPlus, Copy, Check,
  Search, Loader2, RefreshCw,
} from 'lucide-react';
import { LyricsData, Song } from '../types';
import { formatSongDisplay, formatDurationLabel, parseDurationToSeconds } from '../utils/music';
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

interface SongDetailViewProps {
  song: Song;
  isCurrent: boolean;
  isPlaying: boolean;
  currentTime: number;
  isLiked: boolean;
  likedSongIds: Set<string>;
  preferFullLyrics?: boolean;
  onBack: () => void;
  onTogglePlay: (song: Song) => void;
  onOpenSong: (song: Song, context?: Song[]) => void;
  onSeek: (seconds: number) => void;
  onToggleLike: (song: Song) => void;
  onAddToPlaylist: (song: Song) => void;
  onAddToQueue: (song: Song) => void;
  onViewArtist: (artist: string) => void;
}

// Fast in-memory client caches so navigating back & forth between songs is instant
const clientLyricsCache = new Map<string, LyricsData>();
const clientSimilarCache = new Map<string, Song[]>();

export function SongDetailView({
  song,
  isCurrent,
  isPlaying,
  currentTime,
  isLiked,
  likedSongIds,
  preferFullLyrics = false,
  onBack,
  onTogglePlay,
  onOpenSong,
  onSeek,
  onToggleLike,
  onAddToPlaylist,
  onAddToQueue,
  onViewArtist,
}: SongDetailViewProps) {
  const display = formatSongDisplay(song);
  const durationLabel = formatDurationLabel(song.duration);

  const [lyrics, setLyrics] = useState<LyricsData | null>(() => clientLyricsCache.get(song.id) || null);
  const [lyricsLoading, setLyricsLoading] = useState(() => !clientLyricsCache.has(song.id));
  const [lyricsMode, setLyricsMode] = useState<'synced' | 'full'>(preferFullLyrics ? 'full' : 'synced');
  const [copied, setCopied] = useState(false);

  const [similarSongs, setSimilarSongs] = useState<Song[]>(() => clientSimilarCache.get(song.id) || []);
  const [similarLoading, setSimilarLoading] = useState(() => !clientSimilarCache.has(song.id));
  const [refreshTick, setRefreshTick] = useState(0);

  const [isSearchingManual, setIsSearchingManual] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [candidates, setCandidates] = useState<LyricsCandidate[]>([]);
  const [manualLoading, setManualLoading] = useState(false);

  const [autoFollow, setAutoFollow] = useState(true);
  const lyricsScrollRef = useRef<HTMLDivElement>(null);
  const activeLineRef = useRef<HTMLButtonElement>(null);
  const manualScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Load lyrics + >=10 similar songs in parallel with instant client cache
  useEffect(() => {
    let cancelled = false;
    const { title, artist } = formatSongDisplay(song);
    const dur = song.durationSeconds || parseDurationToSeconds(song.duration);

    setManualQuery(`${artist} ${title}`.trim());
    setIsSearchingManual(false);
    setCandidates([]);
    setAutoFollow(true);

    const cachedLyrics = clientLyricsCache.get(song.id);
    if (cachedLyrics) {
      setLyrics(cachedLyrics);
      setLyricsLoading(false);
      setLyricsMode(preferFullLyrics || !cachedLyrics.synced?.length ? 'full' : 'synced');
    } else {
      setLyricsLoading(true);
      setLyrics(null);
      setLyricsMode(preferFullLyrics ? 'full' : 'synced');
      const params = new URLSearchParams({ title, artist });
      if (dur > 0) params.set('duration', String(Math.round(dur)));
      fetch(`/api/lyrics?${params.toString()}`)
        .then((res) => res.json())
        .then((data: LyricsData) => {
          if (cancelled) return;
          clientLyricsCache.set(song.id, data);
          setLyrics(data);
          setLyricsLoading(false);
          if (!data.synced?.length && data.plain) setLyricsMode('full');
        })
        .catch(() => {
          if (cancelled) return;
          setLyrics({
            found: false,
            synced: [],
            plain: null,
            trackName: title,
            artistName: artist,
            source: null,
          });
          setLyricsLoading(false);
        });
    }

    const cachedSim = refreshTick === 0 ? clientSimilarCache.get(song.id) : undefined;
    if (cachedSim && cachedSim.length >= 10) {
      setSimilarSongs(cachedSim);
      setSimilarLoading(false);
    } else {
      setSimilarLoading(true);
      const simParams = new URLSearchParams({
        title,
        artist,
        excludeId: song.id,
        limit: '14',
      });
      fetch(`/api/similar?${simParams.toString()}`)
        .then((res) => res.json())
        .then((d) => {
          if (cancelled) return;
          const list = Array.isArray(d.items) ? d.items : [];
          if (list.length > 0) clientSimilarCache.set(song.id, list);
          setSimilarSongs(list);
        })
        .catch(() => {
          if (!cancelled) setSimilarSongs([]);
        })
        .finally(() => {
          if (!cancelled) setSimilarLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [song.id, preferFullLyrics, refreshTick]);

  const activeIndex = (() => {
    if (!isCurrent || !lyrics?.synced?.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (currentTime + 0.25 >= lyrics.synced[i].time) idx = i;
      else break;
    }
    return idx;
  })();

  useEffect(() => {
    if (lyricsMode !== 'synced' || !autoFollow || !activeLineRef.current || !lyricsScrollRef.current) return;
    const el = activeLineRef.current;
    const container = lyricsScrollRef.current;
    const targetTop = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [activeIndex, autoFollow, lyricsMode]);

  const handleLyricsScroll = () => {
    if (lyricsMode !== 'synced' || !lyrics?.synced?.length) return;
    setAutoFollow(false);
    if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    manualScrollTimerRef.current = setTimeout(() => setAutoFollow(true), 5000);
  };

  useEffect(() => {
    return () => {
      if (manualScrollTimerRef.current) clearTimeout(manualScrollTimerRef.current);
    };
  }, []);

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

  const fullLyricsText = getCleanFullText();
  const hasSynced = Boolean(lyrics?.synced?.length);
  const hasFull = Boolean(fullLyricsText);

  const copyLyrics = () => {
    if (!fullLyricsText) return;
    const formatted = `${display.title} — ${display.artist}\n\n${fullLyricsText}`;
    navigator.clipboard?.writeText(formatted).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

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
    const next: LyricsData = {
      found: true,
      synced: cand.synced,
      plain: cand.plain,
      trackName: cand.trackName,
      artistName: cand.artistName,
      albumName: cand.albumName,
      source: cand.source,
    };
    clientLyricsCache.set(song.id, next);
    setLyrics(next);
    setIsSearchingManual(false);
    setCandidates([]);
    setAutoFollow(true);
    setLyricsMode(preferFullLyrics || !cand.synced.length ? 'full' : 'synced');
  };

  const showPlaying = isCurrent && isPlaying;

  return (
    <div className="space-y-8 pb-10">
      {/* Spotify-style Track Hero */}
      <div className="relative overflow-hidden rounded-2xl bg-surface">
        {/* Soft artwork backdrop blur */}
        {song.thumbnail && (
          <img
            src={song.thumbnail}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover scale-125 blur-3xl opacity-30 pointer-events-none select-none"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/35 via-canvas/70 to-canvas/95 pointer-events-none" />

        <div className="relative z-10 p-5 sm:p-8 space-y-6">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
          >
            <ArrowLeft size={15} />
            Back
          </button>

          <div className="flex flex-col sm:flex-row sm:items-end gap-6">
            <div className="shrink-0">
              <Artwork
                src={song.thumbnail}
                videoId={song.id}
                alt={display.title}
                className="w-36 h-36 sm:w-48 sm:h-48 lg:w-52 lg:h-52 shadow-2xl"
                rounded="rounded-xl"
                iconSize={40}
              />
            </div>

            <div className="min-w-0 flex-1 space-y-2.5">
              <p className="text-xs font-medium text-ink-muted">Song</p>
              <h1 className="text-2xl sm:text-4xl lg:text-[42px] font-display font-bold tracking-tight text-ink leading-[1.08] line-clamp-2">
                {display.title}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
                <button
                  type="button"
                  onClick={() => onViewArtist(display.artist)}
                  className="font-semibold text-ink hover:underline underline-offset-2"
                >
                  {display.artist}
                </button>
                {durationLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{durationLabel}</span>
                  </>
                )}
                {lyrics?.albumName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate max-w-[260px]">{lyrics.albumName}</span>
                  </>
                )}
              </div>

              {/* Clean single-row actions */}
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => onTogglePlay(song)}
                  className="h-11 px-6 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  {showPlaying ? (
                    <>
                      <Pause size={17} className="fill-white" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play size={17} className="fill-white translate-x-[1px]" />
                      Play
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLike(song)}
                  aria-label={isLiked ? 'Remove from Liked' : 'Save to Liked'}
                  className={`h-11 w-11 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                    isLiked
                      ? 'bg-accent/15 text-accent hover:bg-accent/25'
                      : 'bg-white/[0.08] text-ink hover:bg-white/[0.14]'
                  }`}
                >
                  <Heart size={18} className={isLiked ? 'fill-accent' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => onAddToPlaylist(song)}
                  title="Add to playlist"
                  aria-label="Add to playlist"
                  className="h-11 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-ink text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus size={16} />
                  Add to playlist
                </button>
                <button
                  type="button"
                  onClick={() => onAddToQueue(song)}
                  title="Add to queue"
                  aria-label="Add to queue"
                  className="h-11 w-11 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-ink flex items-center justify-center transition-colors shrink-0"
                >
                  <ListPlus size={17} />
                </button>
                {hasFull && (
                  <button
                    type="button"
                    onClick={copyLyrics}
                    title="Copy formatted lyrics"
                    className="h-11 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-ink text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    {copied ? <Check size={15} className="text-accent" /> : <Copy size={15} />}
                    {copied ? 'Copied' : 'Copy lyrics'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Lyrics + 10+ Similar Songs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Lyrics Column */}
        <section className="lg:col-span-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-display font-semibold text-ink">Lyrics</h2>
              {lyrics?.source && (
                <span className="text-xs text-ink-faint">{lyrics.source}</span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-lg bg-surface">
                <button
                  type="button"
                  disabled={!hasSynced && !lyricsLoading}
                  onClick={() => setLyricsMode('synced')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors disabled:opacity-40 whitespace-nowrap ${
                    lyricsMode === 'synced' ? 'bg-white/[0.12] text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Synced
                </button>
                <button
                  type="button"
                  onClick={() => setLyricsMode('full')}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    lyricsMode === 'full' ? 'bg-white/[0.12] text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Full text
                </button>
              </div>
              <button
                type="button"
                onClick={() => setIsSearchingManual((v) => !v)}
                title="Find a different lyrics match"
                aria-label="Find a different lyrics match"
                className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  isSearchingManual ? 'bg-white/[0.12] text-ink' : 'text-ink-muted hover:text-ink hover:bg-white/[0.06]'
                }`}
              >
                <Search size={15} />
              </button>
            </div>
          </div>

          {isSearchingManual && (
            <div className="p-4 rounded-xl bg-surface space-y-3">
              <form onSubmit={handleManualSearch} className="flex gap-2">
                <input
                  type="text"
                  value={manualQuery}
                  onChange={(e) => setManualQuery(e.target.value)}
                  placeholder="Song title and artist"
                  className="flex-1 min-w-0 bg-canvas rounded-lg px-3.5 py-2 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-1 focus:ring-accent"
                />
                <button
                  type="submit"
                  disabled={manualLoading}
                  className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  {manualLoading ? 'Searching' : 'Search'}
                </button>
              </form>
              {candidates.length > 0 && (
                <div className="max-h-52 overflow-y-auto custom-scrollbar divide-y divide-white/[0.06]">
                  {candidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={() => applyCandidate(cand)}
                      className="w-full text-left py-2.5 px-2 hover:bg-white/[0.05] rounded-lg transition-colors"
                    >
                      <p className="text-sm font-medium text-ink truncate">{cand.trackName}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {cand.artistName}
                        {cand.hasSynced ? ' · Synced & full text' : ' · Full text'}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div
            ref={lyricsScrollRef}
            onWheel={handleLyricsScroll}
            onTouchMove={handleLyricsScroll}
            className="relative rounded-2xl bg-surface/60 p-6 sm:p-8 max-h-[560px] overflow-y-auto custom-scrollbar"
          >
            {lyricsLoading ? (
              <div className="py-20 flex flex-col items-center justify-center gap-3 text-ink-muted">
                <Loader2 size={22} className="animate-spin text-accent" />
                <p className="text-xs">Loading lyrics</p>
              </div>
            ) : lyrics?.instrumental ? (
              <div className="py-20 text-center space-y-1">
                <p className="text-base font-medium text-ink">Instrumental track</p>
                <p className="text-xs text-ink-muted">No vocals on this song.</p>
              </div>
            ) : lyricsMode === 'synced' && hasSynced && lyrics ? (
              <div className="space-y-4">
                {lyrics.synced.map((line, i) => {
                  const isLineActive = i === activeIndex;
                  const isPast = activeIndex >= 0 && i < activeIndex;
                  return (
                    <button
                      key={`${i}-${line.time}`}
                      ref={isLineActive ? activeLineRef : undefined}
                      type="button"
                      onClick={() => {
                        if (!isCurrent) onTogglePlay(song);
                        onSeek(line.time);
                        setAutoFollow(true);
                      }}
                      className={`block w-full text-left transition-all duration-150 origin-left leading-snug text-xl sm:text-2xl font-semibold ${
                        isLineActive
                          ? 'text-ink scale-[1.015]'
                          : isPast
                            ? 'text-ink/40 hover:text-ink/80'
                            : 'text-ink/60 hover:text-ink/90'
                      }`}
                    >
                      {line.text}
                    </button>
                  );
                })}
                {!autoFollow && (
                  <button
                    type="button"
                    onClick={() => setAutoFollow(true)}
                    className="sticky bottom-0 ml-auto block px-3.5 py-2 rounded-full bg-surface-hover text-xs font-medium text-ink shadow-lg"
                  >
                    Jump to current line
                  </button>
                )}
              </div>
            ) : hasFull ? (
              <p className="whitespace-pre-line text-[16px] sm:text-[17px] leading-[1.85] text-ink/90 select-text font-medium">
                {fullLyricsText}
              </p>
            ) : (
              <div className="py-20 text-center space-y-3">
                <p className="text-sm font-medium text-ink">No lyrics found automatically</p>
                <p className="text-xs text-ink-muted">Try searching with just the title and artist.</p>
                <button
                  type="button"
                  onClick={() => setIsSearchingManual(true)}
                  className="px-4 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium text-ink transition-colors"
                >
                  Search lyrics
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Similar Songs Column (Always 10+ songs!) */}
        <section className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-display font-semibold text-ink">More like this</h2>
              <p className="text-xs text-ink-faint tabular-nums">
                {similarLoading
                  ? 'Finding similar tracks...'
                  : `${similarSongs.length} songs matched to ${display.artist}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              title="Refresh similar songs"
              aria-label="Refresh similar songs"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors"
            >
              <RefreshCw size={14} className={similarLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          {similarLoading ? (
            <div className="space-y-2">
              {Array.from({ length: 10 }).map((_, i) => (
                <div key={i} className="h-[60px] rounded-xl bg-surface/60 animate-pulse" />
              ))}
            </div>
          ) : similarSongs.length === 0 ? (
            <div className="py-16 rounded-2xl bg-surface/40 text-center text-xs text-ink-muted">
              No similar songs found right now. Try refreshing.
            </div>
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {similarSongs.map((item, idx) => {
                const info = formatSongDisplay(item);
                const itemLiked = likedSongIds.has(item.id);
                const itemDur = formatDurationLabel(item.duration);
                return (
                  <div
                    key={item.id}
                    onClick={() => onOpenSong(item, similarSongs)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenSong(item, similarSongs);
                      }
                    }}
                    className="group flex items-center gap-3.5 px-2.5 py-2 rounded-xl hover:bg-white/[0.05] transition-colors cursor-pointer"
                  >
                    <span className="w-5 text-center text-xs text-ink-faint tabular-nums shrink-0 group-hover:hidden">
                      {idx + 1}
                    </span>
                    <span className="w-5 hidden group-hover:flex items-center justify-center text-ink shrink-0">
                      <Play size={13} className="fill-ink" />
                    </span>

                    <Artwork
                      src={item.thumbnail}
                      videoId={item.id}
                      alt={info.title}
                      className="w-11 h-11 shrink-0"
                      rounded="rounded-lg"
                    />

                    <div className="flex-1 min-w-0">
                      <p className="text-[14px] font-medium text-ink group-hover:text-accent truncate transition-colors">
                        {info.title}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onViewArtist(info.artist);
                        }}
                        className="text-[12.5px] text-ink-muted hover:text-ink hover:underline underline-offset-2 truncate block max-w-full text-left"
                      >
                        {info.artist}
                      </button>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleLike(item);
                        }}
                        aria-label={itemLiked ? 'Remove from Liked' : 'Save to Liked'}
                        className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                          itemLiked
                            ? 'text-accent'
                            : 'text-ink-faint hover:text-ink sm:opacity-0 sm:group-hover:opacity-100'
                        }`}
                      >
                        <Heart size={14} className={itemLiked ? 'fill-accent' : ''} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddToPlaylist(item);
                        }}
                        aria-label="Add to playlist"
                        className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-ink-faint hover:text-ink opacity-0 group-hover:opacity-100 transition-colors"
                      >
                        <Plus size={15} />
                      </button>
                      {itemDur && (
                        <span className="text-xs text-ink-faint tabular-nums w-10 text-right ml-1">
                          {itemDur}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
