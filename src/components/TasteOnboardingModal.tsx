import { useState, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { Search, Check, X, Loader2, ArrowRight, ArrowLeft } from 'lucide-react';
import { ALL_GENRES, Artist, TasteProfile, TasteWeightEntry } from '../types';
import { BrandLogo } from './BrandLogo';
import { Artwork } from './Artwork';

interface TasteOnboardingModalProps {
  initialProfile: TasteProfile;
  learnedArtists?: TasteWeightEntry[];
  isEditing?: boolean;
  onSave: (profile: TasteProfile) => void;
  onResetLearned?: () => void;
  onClose?: () => void;
  safeFetch: (url: string) => Promise<any>;
}

const CURATED_ARTISTS: string[] = [
  'Morgan Wallen', 'Luke Combs', 'Zach Bryan', 'Chris Stapleton', 'Riley Green',
  'HARDY', 'Jelly Roll', 'Bailey Zimmerman', 'Kane Brown', 'Cody Johnson',
  'Tyler Childers', 'Ella Langley', 'Sabrina Carpenter', 'Taylor Swift', 'Chappell Roan',
  'Olivia Rodrigo', 'Billie Eilish', 'Gracie Abrams', 'Dua Lipa', 'Tate McRae',
  'Ariana Grande', 'Bruno Mars', 'Benson Boone', 'Teddy Swims', 'Kendrick Lamar',
  'Drake', 'Travis Scott', 'J. Cole', 'Future', 'Don Toliver',
  'Tyler, The Creator', 'Metro Boomin', '21 Savage', 'Post Malone', 'BigXthaPlug',
  'SZA', 'The Weeknd', 'Frank Ocean', 'Brent Faiyaz', 'Daniel Caesar',
  'Summer Walker', 'Kehlani', 'Bryson Tiller', 'Noah Kahan', 'Hozier',
  'Clairo', 'Phoebe Bridgers', 'The Lumineers', 'Mt. Joy', 'Tame Impala',
  'Beabadoobee', 'Bad Bunny', 'Feid', 'Karol G', 'Arctic Monkeys',
  'Foo Fighters', 'Green Day', 'Linkin Park', 'Paramore', 'The Killers',
  'Red Hot Chili Peppers', 'Blink-182',
];

const AVATAR_TONES = [
  'bg-orange-500/20 text-orange-300',
  'bg-blue-500/20 text-blue-300',
  'bg-emerald-500/20 text-emerald-300',
  'bg-rose-500/20 text-rose-300',
  'bg-amber-500/20 text-amber-300',
  'bg-violet-500/20 text-violet-300',
  'bg-cyan-500/20 text-cyan-300',
];

// Fast in-memory client cache so repeated typing/opening is instantaneous
const clientArtistCache = new Map<string, Artist[]>();

function getTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function TasteOnboardingModal({
  initialProfile,
  learnedArtists = [],
  isEditing = false,
  onSave,
  onResetLearned,
  onClose,
  safeFetch,
}: TasteOnboardingModalProps) {
  const [step, setStep] = useState<'artists' | 'genres'>('artists');
  const [selectedArtists, setSelectedArtists] = useState<Artist[]>(initialProfile.artists || []);
  const [selectedGenres, setSelectedGenres] = useState<string[]>(initialProfile.genres || []);
  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<Artist[]>([]);
  const [searching, setSearching] = useState(false);

  // Instant local fuzzy matches (zero network wait)
  const localMatches = useMemo<Artist[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return CURATED_ARTISTS.slice(0, 24).map((name) => ({ name, thumbnail: '' }));
    return CURATED_ARTISTS
      .filter((name) => name.toLowerCase().includes(q))
      .slice(0, 12)
      .map((name) => ({ name, thumbnail: '' }));
  }, [query]);

  // Fast cached live artist search layered cleanly on top of instant local matches
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteResults([]);
      setSearching(false);
      return;
    }
    const key = trimmed.toLowerCase();
    const cached = clientArtistCache.get(key);
    if (cached) {
      setRemoteResults(cached);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const t = setTimeout(() => {
      safeFetch(`/api/artist/search?q=${encodeURIComponent(trimmed)}`)
        .then((d) => {
          const items = Array.isArray(d.items) ? d.items : [];
          clientArtistCache.set(key, items);
          if (!cancelled) setRemoteResults(items);
        })
        .catch(() => {
          if (!cancelled) setRemoteResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [query, safeFetch]);

  // Merge local + remote without duplicates so UI updates immediately as you type
  const displayedArtists = useMemo<Artist[]>(() => {
    const q = query.trim();
    if (q.length < 2) return localMatches;
    const seen = new Set<string>();
    const merged: Artist[] = [];
    // Prefer remote items first when they include thumbnails
    for (const a of [...remoteResults, ...localMatches]) {
      const k = a.name.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push(a);
    }
    return merged.slice(0, 18);
  }, [query, localMatches, remoteResults]);

  const toggleArtist = (artist: Artist) => {
    setSelectedArtists((prev) => {
      const exists = prev.some((a) => a.name.toLowerCase() === artist.name.toLowerCase());
      if (exists) return prev.filter((a) => a.name.toLowerCase() !== artist.name.toLowerCase());
      return [...prev, artist];
    });
  };

  const toggleGenre = (genre: string) => {
    setSelectedGenres((prev) =>
      prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre]
    );
  };

  const canAdvance = selectedArtists.length >= 3 || learnedArtists.length >= 3;

  const commitSave = () => {
    onSave({
      completed: true,
      artists: selectedArtists,
      genres: selectedGenres,
    });
  };

  return (
    <div
      onClick={() => isEditing && onClose?.()}
      className="fixed inset-0 z-[110] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, y: 14, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 14, scale: 0.98 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-3xl max-h-[90vh] bg-[#121216] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-6 pt-6 pb-4 flex items-start justify-between gap-4 shrink-0">
          <div className="space-y-3 min-w-0">
            <div className="flex items-center gap-3">
              <BrandLogo size="sm" />
              <span className="text-ink-faint text-xs">·</span>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setStep('artists')}
                  className={`font-medium transition-colors whitespace-nowrap ${
                    step === 'artists' ? 'text-ink' : 'text-ink-faint hover:text-ink-muted'
                  }`}
                >
                  Artists
                </button>
                <span className="text-ink-faint">/</span>
                <button
                  type="button"
                  onClick={() => canAdvance && setStep('genres')}
                  className={`font-medium transition-colors whitespace-nowrap ${
                    step === 'genres' ? 'text-ink' : 'text-ink-faint hover:text-ink-muted'
                  }`}
                >
                  Genres
                </button>
              </div>
            </div>
            <div>
              <h2 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-ink">
                {step === 'artists' ? 'Choose artists you like' : 'Pick your genres'}
              </h2>
              <p className="text-sm text-ink-muted mt-1">
                {step === 'artists'
                  ? 'Tune Trail blends these with what you actually play, finish, and like.'
                  : 'Select a few genres to keep your feed fresh.'}
              </p>
            </div>
          </div>
          {isEditing && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.08] shrink-0 transition-colors"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-6 pb-6 space-y-6">
          {step === 'artists' ? (
            <>
              {/* Instant Search */}
              <div className="relative flex items-center">
                <Search size={16} className="absolute left-4 text-ink-faint pointer-events-none" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search any artist"
                  autoFocus
                  className="w-full h-11 pl-11 pr-10 rounded-full bg-white/[0.07] focus:bg-white/[0.1] text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent/60 transition-colors"
                />
                {searching ? (
                  <Loader2 size={16} className="absolute right-4 animate-spin text-ink-muted" />
                ) : query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="absolute right-3.5 text-ink-muted hover:text-ink p-1"
                  >
                    <X size={14} />
                  </button>
                ) : null}
              </div>

              {/* Learned from listening */}
              {learnedArtists.length > 0 && !query.trim() && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-ink-muted">
                      Learned from your listening
                    </p>
                    {onResetLearned && (
                      <button
                        type="button"
                        onClick={onResetLearned}
                        className="text-xs text-ink-faint hover:text-ink transition-colors"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">
                    {learnedArtists.slice(0, 8).map((entry) => {
                      const active = selectedArtists.some(
                        (a) => a.name.toLowerCase() === entry.artist.toLowerCase()
                      );
                      return (
                        <button
                          key={entry.artist}
                          type="button"
                          onClick={() => toggleArtist({ name: entry.artist, thumbnail: '' })}
                          className={`inline-flex items-center gap-1.5 font-medium transition-colors ${
                            active ? 'text-accent' : 'text-ink hover:text-accent'
                          }`}
                        >
                          <span>{entry.artist}</span>
                          <span className="text-ink-faint text-xs tabular-nums">
                            · {entry.plays}p{entry.likes > 0 ? ` ${entry.likes}L` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Selected summary line */}
              {selectedArtists.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-ink-faint tabular-nums mr-1">
                    {selectedArtists.length} selected:
                  </span>
                  {selectedArtists.map((artist) => (
                    <button
                      key={artist.name}
                      type="button"
                      onClick={() => toggleArtist(artist)}
                      className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1 rounded-full bg-white/[0.1] hover:bg-white/[0.16] text-xs font-medium text-ink transition-colors"
                    >
                      <span>{artist.name}</span>
                      <X size={12} className="text-ink-muted" />
                    </button>
                  ))}
                </div>
              )}

              {/* Spotify-style Circular Artist Grid */}
              <div className="space-y-3">
                <p className="text-xs font-medium text-ink-faint">
                  {query.trim().length >= 2 ? 'Matching artists' : 'Popular artists'}
                </p>
                {displayedArtists.length === 0 ? (
                  <p className="py-10 text-center text-sm text-ink-muted">
                    No artists matched &ldquo;{query}&rdquo;.
                  </p>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-x-3 gap-y-5">
                    {displayedArtists.map((artist) => {
                      const active = selectedArtists.some(
                        (a) => a.name.toLowerCase() === artist.name.toLowerCase()
                      );
                      return (
                        <button
                          key={artist.name}
                          type="button"
                          onClick={() => toggleArtist(artist)}
                          className="group flex flex-col items-center gap-2 text-center focus:outline-none"
                        >
                          <div
                            className={`relative w-16 h-16 sm:w-[72px] sm:h-[72px] rounded-full transition-transform duration-150 group-hover:scale-[1.04] group-active:scale-95 ${
                              active ? 'ring-[2.5px] ring-accent ring-offset-2 ring-offset-[#121216]' : ''
                            }`}
                          >
                            {artist.thumbnail ? (
                              <Artwork
                                src={artist.thumbnail}
                                alt={artist.name}
                                className="w-full h-full"
                                rounded="rounded-full"
                                iconSize={20}
                              />
                            ) : (
                              <div
                                className={`w-full h-full rounded-full flex items-center justify-center text-base font-display font-bold ${getTone(artist.name)}`}
                              >
                                {getInitials(artist.name)}
                              </div>
                            )}
                            {active && (
                              <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-accent text-white flex items-center justify-center shadow-lg">
                                <Check size={13} strokeWidth={2.5} />
                              </span>
                            )}
                          </div>
                          <span
                            className={`text-xs font-medium leading-tight line-clamp-2 max-w-full ${
                              active ? 'text-ink' : 'text-ink-muted group-hover:text-ink'
                            }`}
                          >
                            {artist.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              {ALL_GENRES.map((genre) => {
                const active = selectedGenres.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => toggleGenre(genre)}
                    className={`h-14 px-4 rounded-xl flex items-center justify-between text-sm font-semibold transition-all duration-150 active:scale-[0.98] ${
                      active
                        ? 'bg-accent text-white'
                        : 'bg-white/[0.06] text-ink hover:bg-white/[0.11]'
                    }`}
                  >
                    <span className="truncate">{genre}</span>
                    {active && <Check size={16} strokeWidth={2.5} className="shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-canvas/70 flex items-center justify-between gap-3 shrink-0">
          {step === 'artists' ? (
            <>
              <button
                type="button"
                onClick={() => (isEditing && onClose ? onClose() : commitSave())}
                className="text-xs font-medium text-ink-muted hover:text-ink transition-colors px-2 py-2"
              >
                {isEditing ? 'Cancel' : 'Skip for now'}
              </button>
              <div className="flex items-center gap-3">
                <span className="text-xs text-ink-faint tabular-nums hidden sm:inline">
                  {selectedArtists.length >= 3
                    ? 'Ready'
                    : `Pick ${Math.max(0, 3 - selectedArtists.length)} more`}
                </span>
                <button
                  type="button"
                  disabled={!canAdvance}
                  onClick={() => setStep('genres')}
                  className="h-10 px-6 rounded-full bg-accent hover:bg-accent-hover disabled:opacity-40 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                >
                  Next
                  <ArrowRight size={15} />
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep('artists')}
                className="h-10 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-ink inline-flex items-center gap-1.5 transition-colors"
              >
                <ArrowLeft size={14} />
                Back
              </button>
              <button
                type="button"
                onClick={commitSave}
                className="h-10 px-7 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
              >
                <Check size={15} strokeWidth={2.5} />
                Done
              </button>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
