import { motion } from 'motion/react';
import { X, BarChart3, Music2, Heart, ListMusic, Play, Clock } from 'lucide-react';
import { Playlist, Song } from '../types';
import { formatSongDisplay, parseDurationToSeconds } from '../utils/music';
import { Artwork } from './Artwork';

interface ListeningStatsModalProps {
  playStats: Record<string, { count: number; lastPlayed: number }>;
  recentlyPlayed: Song[];
  likedSongs: Song[];
  playlists: Playlist[];
  onPlaySong: (song: Song, context?: Song[]) => void;
  onViewArtist: (artist: string) => void;
  onClose: () => void;
}

function formatTotalDuration(totalSec: number): string {
  if (totalSec <= 0) return '0m';
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

export function ListeningStatsModal({
  playStats,
  recentlyPlayed,
  likedSongs,
  playlists,
  onPlaySong,
  onViewArtist,
  onClose,
}: ListeningStatsModalProps) {
  // Collect all unique known songs across library and history
  const songMap = new Map<string, Song>();
  for (const s of [...recentlyPlayed, ...likedSongs, ...playlists.flatMap((p) => p.songs)]) {
    if (s?.id && !songMap.has(s.id)) songMap.set(s.id, s);
  }

  const totalPlays = Object.values(playStats).reduce((acc, v) => acc + (v?.count || 0), 0);
  const totalSavedSec = likedSongs.reduce(
    (acc, s) => acc + (s.durationSeconds || parseDurationToSeconds(s.duration)),
    0
  );

  // Top tracks by actual play count
  const topTracks = Object.entries(playStats)
    .map(([id, stat]) => ({ song: songMap.get(id), count: stat?.count || 0 }))
    .filter((entry): entry is { song: Song; count: number } => !!entry.song && entry.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Top artists aggregated from actual play counts
  const artistTotals = new Map<string, number>();
  for (const [id, stat] of Object.entries(playStats)) {
    const song = songMap.get(id);
    if (!song) continue;
    const { artist } = formatSongDisplay(song);
    if (!artist || artist === 'Unknown artist') continue;
    artistTotals.set(artist, (artistTotals.get(artist) || 0) + (stat?.count || 0));
  }
  const topArtists = Array.from(artistTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);
  const maxArtistPlays = topArtists[0]?.[1] || 1;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[86vh] bg-sidebar border border-line rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
              <BarChart3 size={18} />
            </div>
            <div>
              <h2 className="text-lg font-display font-bold text-ink">Listening stats</h2>
              <p className="text-xs text-ink-muted">Your real Tune Trail listening activity</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close stats"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6 space-y-6">
          {/* KPI Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-xl bg-surface border border-line space-y-1">
              <div className="flex items-center gap-1.5 text-ink-faint text-[11px]">
                <Play size={11} />
                Total plays
              </div>
              <p className="text-2xl font-display font-bold text-ink tabular-nums">{totalPlays}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-surface border border-line space-y-1">
              <div className="flex items-center gap-1.5 text-ink-faint text-[11px]">
                <Heart size={11} />
                Liked
              </div>
              <p className="text-2xl font-display font-bold text-ink tabular-nums">{likedSongs.length}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-surface border border-line space-y-1">
              <div className="flex items-center gap-1.5 text-ink-faint text-[11px]">
                <ListMusic size={11} />
                Playlists
              </div>
              <p className="text-2xl font-display font-bold text-ink tabular-nums">{playlists.length}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-surface border border-line space-y-1">
              <div className="flex items-center gap-1.5 text-ink-faint text-[11px]">
                <Clock size={11} />
                Liked time
              </div>
              <p className="text-2xl font-display font-bold text-ink tabular-nums">{formatTotalDuration(totalSavedSec)}</p>
            </div>
          </div>

          {topArtists.length === 0 && topTracks.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-ink-muted">
              <Music2 size={26} className="mx-auto text-ink-faint" />
              <p className="text-sm font-medium text-ink">No stats yet</p>
              <p className="text-xs text-ink-faint">Play a few songs and your top artists and tracks will show up here.</p>
            </div>
          ) : (
            <>
              {topArtists.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Top artists</h3>
                  <div className="space-y-2.5">
                    {topArtists.map(([artist, count], idx) => (
                      <button
                        key={artist}
                        type="button"
                        onClick={() => {
                          onClose();
                          onViewArtist(artist);
                        }}
                        className="w-full text-left p-2.5 rounded-xl bg-surface hover:bg-surface-hover border border-line space-y-1.5 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-ink truncate">
                            <span className="text-ink-faint tabular-nums mr-2">{idx + 1}.</span>
                            {artist}
                          </span>
                          <span className="text-ink-muted tabular-nums shrink-0">
                            {count} play{count === 1 ? '' : 's'}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className="h-full bg-accent rounded-full transition-all duration-300"
                            style={{ width: `${Math.max(8, Math.round((count / maxArtistPlays) * 100))}%` }}
                          />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {topTracks.length > 0 && (
                <section className="space-y-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Most played songs</h3>
                  <div className="divide-y divide-white/[0.05] rounded-xl border border-line bg-surface overflow-hidden">
                    {topTracks.map(({ song, count }, idx) => {
                      const d = formatSongDisplay(song);
                      return (
                        <button
                          key={song.id}
                          type="button"
                          onClick={() => {
                            onPlaySong(song, topTracks.map((t) => t.song));
                            onClose();
                          }}
                          className="w-full flex items-center gap-3 px-3 py-2.5 hover:bg-white/[0.05] text-left transition-colors"
                        >
                          <span className="text-xs text-ink-faint tabular-nums w-4 text-center">{idx + 1}</span>
                          <Artwork src={song.thumbnail} videoId={song.id} alt={d.title} className="w-9 h-9" rounded="rounded-md" />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs font-medium text-ink truncate">{d.title}</p>
                            <p className="text-[11px] text-ink-muted truncate">{d.artist}</p>
                          </div>
                          <span className="text-[11px] font-medium text-accent tabular-nums shrink-0">
                            {count}×
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
