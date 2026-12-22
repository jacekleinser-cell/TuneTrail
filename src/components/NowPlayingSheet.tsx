import { useState } from 'react';
import { motion } from 'motion/react';
import {
  ChevronDown, Play, Pause, SkipBack, SkipForward, Heart, Shuffle, Repeat,
  AlignLeft, ListMusic, Plus, Video,
} from 'lucide-react';
import { Song } from '../types';
import { formatSongDisplay, formatTime } from '../utils/music';
import { Artwork } from './Artwork';
import { LyricsView } from './LyricsView';

interface NowPlayingSheetProps {
  song: Song;
  queue: Song[];
  isPlaying: boolean;
  isLiked: boolean;
  isShuffle: boolean;
  isRepeat: boolean;
  currentTime: number;
  duration: number;
  initialTab?: 'player' | 'lyrics' | 'queue';
  onClose: () => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onToggleLike: (song: Song) => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onAddToPlaylist: (song: Song) => void;
  onPlayFromQueue: (song: Song) => void;
  onViewArtist: (artist: string) => void;
  onToggleVideo: () => void;
  preferFullLyrics?: boolean;
  likedSongIds?: Set<string>;
}

export function NowPlayingSheet({
  song,
  queue,
  isPlaying,
  isLiked,
  isShuffle,
  isRepeat,
  currentTime,
  duration,
  initialTab = 'player',
  onClose,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onToggleLike,
  onToggleShuffle,
  onToggleRepeat,
  onAddToPlaylist,
  onPlayFromQueue,
  onViewArtist,
  onToggleVideo,
  preferFullLyrics = false,
  likedSongIds,
}: NowPlayingSheetProps) {
  const [tab, setTab] = useState<'player' | 'lyrics' | 'queue'>(initialTab);
  const { title, artist } = formatSongDisplay(song);
  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <motion.div
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
      className="fixed inset-0 z-[90] bg-canvas flex flex-col overflow-hidden"
    >
      {/* Subtle ambient artwork glow */}
      {song.thumbnail && (
        <div
          className="absolute inset-0 bg-cover bg-center opacity-20 blur-3xl scale-125 pointer-events-none"
          style={{ backgroundImage: `url(${song.thumbnail})` }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-canvas/75 via-canvas/88 to-canvas pointer-events-none" />

      {/* Top bar */}
      <div className="relative z-10 flex items-center justify-between px-4 py-3 sm:px-8 sm:py-4 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close now playing"
          className="w-10 h-10 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.08] transition-colors"
        >
          <ChevronDown size={22} />
        </button>

        <div className="inline-flex items-center gap-1 p-1 bg-white/[0.06] rounded-lg">
          {([
            { id: 'player', label: 'Playing' },
            { id: 'lyrics', label: 'Lyrics' },
            { id: 'queue', label: 'Up next' },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                tab === item.id ? 'bg-white/15 text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            onClose();
            onToggleVideo();
          }}
          title="Toggle video preview"
          aria-label="Toggle video preview"
          className="w-10 h-10 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.08] transition-colors"
        >
          <Video size={18} />
        </button>
      </div>

      {/* Main Content */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col">
        {tab === 'lyrics' ? (
          <div className="flex-1 min-h-0 max-w-4xl w-full mx-auto">
            <LyricsView
              song={song}
              currentTime={currentTime}
              onSeek={onSeek}
              expanded
              preferFullLyrics={preferFullLyrics}
              likedSongIds={likedSongIds}
              onPlaySong={(s) => onPlayFromQueue(s)}
              onToggleLike={onToggleLike}
              onAddToPlaylist={onAddToPlaylist}
              onViewArtist={(a) => {
                onClose();
                onViewArtist(a);
              }}
            />
          </div>
        ) : tab === 'queue' ? (
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar max-w-2xl w-full mx-auto px-4 pb-8">
            <p className="text-xs font-medium text-ink-muted mb-3">Playing next · {queue.length} songs</p>
            <div className="divide-y divide-white/[0.05]">
              {queue.map((item, idx) => {
                const info = formatSongDisplay(item);
                const active = item.id === song.id;
                return (
                  <button
                    key={`${item.id}-${idx}`}
                    type="button"
                    onClick={() => onPlayFromQueue(item)}
                    className={`w-full flex items-center gap-3 py-2.5 px-2 rounded-lg text-left transition-colors ${
                      active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <Artwork src={item.thumbnail} videoId={item.id} alt={info.title} className="w-10 h-10" rounded="rounded-md" />
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm font-medium truncate ${active ? 'text-accent' : 'text-ink'}`}>{info.title}</p>
                      <p className="text-xs text-ink-muted truncate">{info.artist}</p>
                    </div>
                    <span className="text-xs text-ink-faint tabular-nums">{item.duration}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center px-6 sm:px-10 max-w-xl w-full mx-auto gap-7">
            <Artwork
              src={song.thumbnail}
              videoId={song.id}
              alt={title}
              className="w-full max-w-[340px] aspect-square shadow-[0_28px_80px_rgba(0,0,0,0.65)]"
              rounded="rounded-2xl"
              iconSize={56}
            />

            <div className="w-full flex items-center justify-between gap-4">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setTab('lyrics')}
                  className="text-xl sm:text-2xl font-display font-bold text-ink hover:text-accent truncate block max-w-full text-left transition-colors"
                >
                  {title}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onViewArtist(artist);
                  }}
                  className="text-sm text-ink-muted hover:text-ink truncate block max-w-full"
                >
                  {artist}
                </button>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onAddToPlaylist(song)}
                  aria-label="Add to playlist"
                  className="w-10 h-10 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.08]"
                >
                  <Plus size={20} />
                </button>
                <button
                  type="button"
                  onClick={() => onToggleLike(song)}
                  aria-label={isLiked ? 'Remove from Liked' : 'Like song'}
                  className={`w-10 h-10 rounded-full flex items-center justify-center hover:bg-white/[0.08] ${
                    isLiked ? 'text-accent' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Heart size={20} className={isLiked ? 'fill-accent' : ''} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom transport (always visible inside sheet) */}
      <div className="relative z-10 shrink-0 px-6 sm:px-10 pt-3 pb-6 pb-safe max-w-xl w-full mx-auto space-y-3">
        <div className="space-y-1.5">
          {(() => {
            const safeMax = Number.isFinite(duration) && duration > 0 ? duration : 100;
            const safeValue = Number.isFinite(currentTime) ? Math.max(0, Math.min(currentTime, safeMax)) : 0;
            const safePct = Number.isFinite(progressPct) ? Math.max(0, Math.min(100, progressPct)) : 0;
            return (
              <>
                <input
                  type="range"
                  min={0}
                  max={safeMax}
                  step={0.5}
                  value={safeValue}
                  onChange={(e) => onSeek(Number(e.target.value))}
                  aria-label="Seek position"
                  className="studio-slider w-full"
                  style={{
                    background: `linear-gradient(to right, var(--color-accent) ${safePct}%, rgba(255,255,255,0.16) ${safePct}%)`,
                    height: '4px',
                    borderRadius: '9999px',
                  }}
                />
                <div className="flex justify-between text-[11px] text-ink-muted tabular-nums">
                  <span>{formatTime(safeValue)}</span>
                  <span>{formatTime(Number.isFinite(duration) && duration > 0 ? duration : 0)}</span>
                </div>
              </>
            );
          })()}
        </div>

        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onToggleShuffle}
            aria-label="Toggle shuffle"
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
              isShuffle ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Shuffle size={18} />
          </button>

          <button
            type="button"
            onClick={onPrev}
            aria-label="Previous song"
            className="w-12 h-12 rounded-full flex items-center justify-center text-ink hover:bg-white/[0.08] transition-colors"
          >
            <SkipBack size={24} className="fill-current" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-16 h-16 rounded-full bg-ink text-canvas flex items-center justify-center hover:scale-105 active:scale-95 transition-transform shadow-xl"
          >
            {isPlaying ? <Pause size={26} className="fill-canvas" /> : <Play size={26} className="fill-canvas translate-x-[2px]" />}
          </button>

          <button
            type="button"
            onClick={onNext}
            aria-label="Next song"
            className="w-12 h-12 rounded-full flex items-center justify-center text-ink hover:bg-white/[0.08] transition-colors"
          >
            <SkipForward size={24} className="fill-current" />
          </button>

          <button
            type="button"
            onClick={onToggleRepeat}
            aria-label="Toggle repeat"
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
              isRepeat ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Repeat size={18} />
          </button>
        </div>

        <div className="flex items-center justify-center gap-6 pt-1">
          <button
            type="button"
            onClick={() => setTab(tab === 'lyrics' ? 'player' : 'lyrics')}
            className={`flex items-center gap-1.5 text-xs font-medium transition-colors ${
              tab === 'lyrics' ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <AlignLeft size={14} />
            Lyrics
          </button>
          <button
            type="button"
            onClick={() => setTab(tab === 'queue' ? 'player' : 'queue')}
            className={`flex items-center gap-1.5 text-xs font-medium transition-colors ${
              tab === 'queue' ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <ListMusic size={14} />
            Queue
          </button>
        </div>
      </div>
    </motion.div>
  );
}
