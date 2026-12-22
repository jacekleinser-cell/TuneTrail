import { motion } from 'motion/react';
import { AlertTriangle, Trash2, X, Check } from 'lucide-react';
import { Song } from '../types';
import { formatSongDisplay } from '../utils/music';
import { Artwork } from './Artwork';

interface DuplicateAddWarningProps {
  song: Song;
  playlistName: string;
  onCancel: () => void;
  onConfirmAdd: () => void;
}

export function DuplicateAddWarningModal({
  song,
  playlistName,
  onCancel,
  onConfirmAdd,
}: DuplicateAddWarningProps) {
  const { title, artist } = formatSongDisplay(song);
  return (
    <div className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-sm bg-sidebar border border-line rounded-2xl p-6 space-y-5 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <AlertTriangle size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-lg font-display font-bold text-ink">Already in playlist</h2>
            <p className="text-xs text-ink-muted mt-1 leading-relaxed">
              This song is already inside <span className="text-ink font-medium">"{playlistName}"</span>. Do you want to add another copy?
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 p-3 rounded-xl bg-surface border border-line">
          <Artwork src={song.thumbnail} videoId={song.id} alt={title} className="w-11 h-11 shrink-0" rounded="rounded-lg" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink truncate">{title}</p>
            <p className="text-xs text-ink-muted truncate">{artist}</p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 px-4 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
          >
            Don't add
          </button>
          <button
            type="button"
            onClick={onConfirmAdd}
            className="h-9 px-4 rounded-lg bg-accent hover:bg-accent-hover text-xs font-medium text-white"
          >
            Add anyway
          </button>
        </div>
      </motion.div>
    </div>
  );
}

interface DuplicateCleanerModalProps {
  playlistName: string;
  duplicates: { song: Song; indices: number[] }[];
  onClose: () => void;
  onRemoveAll: () => void;
}

export function DuplicateCleanerModal({
  playlistName,
  duplicates,
  onClose,
  onRemoveAll,
}: DuplicateCleanerModalProps) {
  const totalExtras = duplicates.reduce((sum, g) => sum + (g.indices.length - 1), 0);

  return (
    <div className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-md max-h-[82vh] bg-sidebar border border-line rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between">
          <div>
            <h2 className="text-lg font-display font-bold text-ink">Duplicate checker</h2>
            <p className="text-xs text-ink-muted truncate">{playlistName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-5">
          {duplicates.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <div className="w-11 h-11 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
                <Check size={20} />
              </div>
              <p className="text-sm font-medium text-ink">No duplicates found</p>
              <p className="text-xs text-ink-muted">Every song in this playlist is unique.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-ink-muted">
                Found <span className="text-ink font-semibold">{totalExtras}</span> duplicate {totalExtras === 1 ? 'copy' : 'copies'} across {duplicates.length} {duplicates.length === 1 ? 'song' : 'songs'}. Cleaning keeps the first copy of each song.
              </p>
              <div className="divide-y divide-white/[0.05]">
                {duplicates.map((group) => {
                  const { title, artist } = formatSongDisplay(group.song);
                  return (
                    <div key={group.song.id} className="py-2.5 flex items-center gap-3">
                      <Artwork src={group.song.thumbnail} videoId={group.song.id} alt={title} className="w-10 h-10 shrink-0" rounded="rounded-lg" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{title}</p>
                        <p className="text-xs text-ink-muted truncate">{artist}</p>
                      </div>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 tabular-nums shrink-0">
                        ×{group.indices.length}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-line bg-canvas/40 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
          >
            {duplicates.length === 0 ? 'Done' : 'Cancel'}
          </button>
          {duplicates.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onRemoveAll();
                onClose();
              }}
              className="h-9 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-medium text-white inline-flex items-center gap-1.5"
            >
              <Trash2 size={13} />
              Remove {totalExtras} {totalExtras === 1 ? 'duplicate' : 'duplicates'}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
