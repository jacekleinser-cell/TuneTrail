import { motion } from 'motion/react';
import { Heart, Plus, Play, Pause, Trash2, X, AlignLeft, ListPlus } from 'lucide-react';
import { Song } from '../types';
import { formatSongDisplay, formatDurationLabel } from '../utils/music';
import { Artwork } from './Artwork';

interface TrackRowProps {
  song: Song;
  index?: number;
  showIndex?: boolean;
  isActive?: boolean;
  isPlaying?: boolean;
  isLiked?: boolean;
  isMobile?: boolean;
  compact?: boolean;
  onPlay: (song: Song) => void;
  onToggleLike: (song: Song) => void;
  onAddToPlaylist: (song: Song) => void;
  onViewArtist: (artistName: string) => void;
  onOpenLyrics?: (song: Song) => void;
  onAddToQueue?: (song: Song) => void;
  onRemove?: () => void;
  removeLabel?: string;
}

export function TrackRow({
  song,
  index,
  showIndex = false,
  isActive = false,
  isPlaying = false,
  isLiked = false,
  isMobile = false,
  compact = false,
  onPlay,
  onToggleLike,
  onAddToPlaylist,
  onViewArtist,
  onOpenLyrics,
  onAddToQueue,
  onRemove,
  removeLabel = 'Remove',
}: TrackRowProps) {
  const { title, artist } = formatSongDisplay(song);
  const durationLabel = formatDurationLabel(song.duration);

  const rowInner = (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onPlay(song)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay(song);
        }
      }}
      className={`group relative flex items-center gap-3.5 px-3 rounded-xl transition-colors cursor-pointer select-none border-b border-white/[0.04] last:border-b-0 ${
        compact ? 'py-1.5 min-h-[50px]' : 'py-2.5 min-h-[64px]'
      } ${
        isActive ? 'bg-white/[0.06]' : 'bg-canvas md:bg-transparent hover:bg-white/[0.04]'
      }`}
    >
      {showIndex && (
        <div className="w-6 text-center shrink-0 hidden sm:flex items-center justify-center">
          {isActive && isPlaying ? (
            <div className="flex items-end gap-[2px] h-3.5">
              <span className="w-[2.5px] h-3 bg-accent rounded-full eq-bar" style={{ animationDelay: '0ms' }} />
              <span className="w-[2.5px] h-3.5 bg-accent rounded-full eq-bar" style={{ animationDelay: '180ms' }} />
              <span className="w-[2.5px] h-2.5 bg-accent rounded-full eq-bar" style={{ animationDelay: '320ms' }} />
            </div>
          ) : (
            <span className={`text-xs tabular-nums group-hover:hidden ${isActive ? 'text-accent font-semibold' : 'text-ink-faint'}`}>
              {(index ?? 0) + 1}
            </span>
          )}
          <Play size={13} className="hidden group-hover:block text-ink fill-ink" />
        </div>
      )}

      <div className={`relative shrink-0 ${compact ? 'w-9 h-9' : 'w-11 h-11'}`}>
        <Artwork
          src={song.thumbnail}
          videoId={song.id}
          alt={title}
          className={compact ? 'w-9 h-9' : 'w-11 h-11'}
          rounded="rounded-lg"
        />
        <div
          className={`absolute inset-0 rounded-lg bg-black/55 flex items-center justify-center transition-opacity ${
            isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isActive && isPlaying ? (
            <Pause size={compact ? 14 : 16} className="text-white fill-white" />
          ) : (
            <Play size={compact ? 14 : 16} className="text-white fill-white translate-x-[1px]" />
          )}
        </div>
      </div>

      <div className="flex-1 min-w-0">
        {onOpenLyrics ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLyrics(song);
            }}
            title="View lyrics & similar songs"
            className={`text-[14px] font-medium leading-snug truncate max-w-full block text-left hover:underline underline-offset-2 ${
              isActive ? 'text-accent' : 'text-ink'
            }`}
          >
            {title}
          </button>
        ) : (
          <p className={`text-[14px] font-medium leading-snug truncate ${isActive ? 'text-accent' : 'text-ink'}`}>
            {title}
          </p>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onViewArtist(artist);
          }}
          className="text-[12.5px] text-ink-muted hover:text-ink hover:underline underline-offset-2 transition-colors truncate max-w-full block text-left"
        >
          {artist}
        </button>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        {onOpenLyrics && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenLyrics(song);
            }}
            title="Lyrics & similar songs"
            aria-label={`View lyrics for ${title}`}
            className="hidden sm:flex w-8 h-8 items-center justify-center rounded-full text-ink-faint hover:text-ink hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
          >
            <AlignLeft size={15} />
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleLike(song);
          }}
          title={isLiked ? 'Remove from Liked' : 'Save to Liked'}
          aria-label={isLiked ? `Remove ${title} from Liked` : `Save ${title} to Liked`}
          className={`flex min-w-[36px] min-h-[36px] sm:w-8 sm:h-8 items-center justify-center rounded-full transition-all ${
            isLiked
              ? 'text-accent opacity-100'
              : 'text-ink-faint hover:text-ink hover:bg-white/[0.08] sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          <Heart size={15} className={isLiked ? 'fill-accent' : ''} />
        </button>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onAddToPlaylist(song);
          }}
          title="Add to playlist"
          aria-label={`Add ${title} to playlist`}
          className="hidden sm:flex w-8 h-8 items-center justify-center rounded-full text-ink-faint hover:text-ink hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
        >
          <Plus size={15} />
        </button>

        {onAddToQueue && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAddToQueue(song);
            }}
            title="Add to queue"
            aria-label={`Add ${title} to queue`}
            className="hidden sm:flex w-8 h-8 items-center justify-center rounded-full text-ink-faint hover:text-ink hover:bg-white/[0.08] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
          >
            <ListPlus size={15} />
          </button>
        )}

        {!isMobile && onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            title={removeLabel}
            aria-label={`${removeLabel} ${title}`}
            className="flex w-8 h-8 items-center justify-center rounded-full text-ink-faint hover:text-red-400 hover:bg-red-500/10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all"
          >
            <X size={15} />
          </button>
        )}

        {durationLabel && (
          <span className="text-[12px] text-ink-faint tabular-nums w-11 text-right ml-1">
            {durationLabel}
          </span>
        )}
      </div>
    </div>
  );

  if (isMobile && onRemove) {
    return (
      <div className="relative overflow-hidden rounded-xl">
        <div className="absolute inset-0 bg-red-600/90 flex items-center justify-end px-5 rounded-xl">
          <div className="flex items-center gap-1.5 text-white text-xs font-medium">
            <Trash2 size={16} />
            <span>Remove</span>
          </div>
        </div>
        <motion.div
          drag="x"
          dragConstraints={{ left: -108, right: 0 }}
          dragElastic={0.08}
          onDragEnd={(_, info) => {
            if (info.offset.x < -76) {
              onRemove();
            }
          }}
          className="relative z-10 bg-canvas rounded-xl"
        >
          {rowInner}
        </motion.div>
      </div>
    );
  }

  return rowInner;
}
