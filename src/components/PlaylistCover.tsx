import { useState, ChangeEvent, FormEvent } from 'react';
import { motion } from 'motion/react';
import { X, Upload, Link2, RotateCcw, Check, Disc3, Camera } from 'lucide-react';
import { Song } from '../types';
import { Artwork } from './Artwork';

interface PlaylistCoverProps {
  name: string;
  songs: Song[];
  coverUrl?: string;
  className?: string;
  rounded?: string;
  iconSize?: number;
  editable?: boolean;
  onEditClick?: () => void;
}

export const COVER_PRESETS: { id: string; label: string; css: string }[] = [
  { id: 'sunburst', label: 'Sunburst', css: 'linear-gradient(135deg, #E08A30 0%, #6E3212 58%, #1C120C 100%)' },
  { id: 'mahogany', label: 'Mahogany', css: 'linear-gradient(135deg, #8F4426 0%, #3E1D11 55%, #120B08 100%)' },
  { id: 'whiskey', label: 'Amber Gold', css: 'linear-gradient(135deg, #D9A243 0%, #7C4E18 58%, #1B130B 100%)' },
  { id: 'canyon', label: 'Canyon', css: 'linear-gradient(135deg, #C85B45 0%, #5B231C 58%, #180E0C 100%)' },
  { id: 'pine', label: 'Pine', css: 'linear-gradient(135deg, #3D8F66 0%, #1B4230 60%, #0D1611 100%)' },
  { id: 'midnight', label: 'Midnight', css: 'linear-gradient(135deg, #4B6E94 0%, #1F2E40 60%, #0E1218 100%)' },
];

export function isPresetCover(url?: string): { id: string; label: string; css: string } | null {
  if (!url || !url.startsWith('preset:')) return null;
  const id = url.slice('preset:'.length);
  return COVER_PRESETS.find((p) => p.id === id) || null;
}

export function PlaylistCover({
  name,
  songs,
  coverUrl,
  className = 'w-full aspect-square',
  rounded = 'rounded-xl',
  iconSize = 28,
  editable = false,
  onEditClick,
}: PlaylistCoverProps) {
  const preset = isPresetCover(coverUrl);
  const customImage = coverUrl && !preset ? coverUrl : '';

  // Collect up to 4 unique thumbnails for a Spotify-style 2x2 mosaic when no custom cover is set
  const uniqueThumbs: Song[] = [];
  const seen = new Set<string>();
  for (const s of songs || []) {
    if (!s?.id || seen.has(s.id)) continue;
    seen.add(s.id);
    uniqueThumbs.push(s);
    if (uniqueThumbs.length >= 4) break;
  }

  let inner;
  if (customImage) {
    inner = (
      <img
        src={customImage}
        alt={name}
        referrerPolicy="no-referrer"
        className={`w-full h-full object-cover ${rounded}`}
      />
    );
  } else if (preset) {
    inner = (
      <div
        style={{ background: preset.css }}
        className={`w-full h-full ${rounded} flex flex-col items-center justify-center p-3 text-center`}
      >
        <Disc3 size={iconSize} className="text-white/80 drop-shadow" />
        {iconSize >= 28 && (
          <span className="mt-2 text-xs font-display font-bold text-white/95 line-clamp-2 leading-tight drop-shadow">
            {name}
          </span>
        )}
      </div>
    );
  } else if (uniqueThumbs.length >= 4) {
    inner = (
      <div className={`w-full h-full grid grid-cols-2 grid-rows-2 overflow-hidden ${rounded} bg-surface`}>
        {uniqueThumbs.map((s) => (
          <Artwork
            key={s.id}
            src={s.thumbnail}
            videoId={s.id}
            alt={s.title}
            className="w-full h-full"
            rounded="rounded-none"
            iconSize={12}
          />
        ))}
      </div>
    );
  } else if (uniqueThumbs.length >= 1) {
    inner = (
      <Artwork
        src={uniqueThumbs[0].thumbnail}
        videoId={uniqueThumbs[0].id}
        alt={name}
        className="w-full h-full"
        rounded={rounded}
        iconSize={iconSize}
      />
    );
  } else {
    inner = (
      <div
        style={{ background: COVER_PRESETS[0].css }}
        className={`w-full h-full ${rounded} flex items-center justify-center text-[#F7EFE4]/70`}
      >
        <Disc3 size={iconSize} />
      </div>
    );
  }

  if (editable && onEditClick) {
    return (
      <button
        type="button"
        onClick={onEditClick}
        title="Customize playlist cover"
        aria-label="Customize playlist cover"
        className={`group relative overflow-hidden shrink-0 ${className} ${rounded} shadow-xl focus:outline-none focus:ring-2 focus:ring-accent`}
      >
        {inner}
        <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1.5 text-white">
          <Camera size={22} />
          <span className="text-[11px] font-semibold">Edit cover</span>
        </span>
      </button>
    );
  }

  return (
    <div className={`relative overflow-hidden shrink-0 ${className} ${rounded} bg-surface`}>
      {inner}
    </div>
  );
}

interface PlaylistCoverModalProps {
  playlistName: string;
  songs: Song[];
  currentCover?: string;
  onSave: (coverUrl: string | undefined) => void;
  onClose: () => void;
}

export function PlaylistCoverModal({
  playlistName,
  songs,
  currentCover,
  onSave,
  onClose,
}: PlaylistCoverModalProps) {
  const [draft, setDraft] = useState<string>(currentCover || '');
  const [urlInput, setUrlInput] = useState<string>(
    currentCover && !currentCover.startsWith('preset:') && !currentCover.startsWith('data:') ? currentCover : ''
  );
  const [error, setError] = useState('');

  const handleFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Pick a valid image file (PNG, JPG, or WebP).');
      return;
    }
    setError('');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Resize cleanly to 480x480 square JPEG so it fits comfortably in localStorage & Firestore
        const canvas = document.createElement('canvas');
        const size = 480;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        setDraft(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => setError('Could not load that image.');
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const applyUrl = (e: FormEvent) => {
    e.preventDefault();
    const clean = urlInput.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean)) {
      setError('Enter a direct https:// image URL.');
      return;
    }
    setError('');
    setDraft(clean);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[115] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.16 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-sidebar border border-line rounded-2xl shadow-2xl overflow-hidden flex flex-col"
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between">
          <div>
            <h2 className="text-lg font-display font-bold text-ink">Customize cover</h2>
            <p className="text-xs text-ink-muted truncate">{playlistName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.08]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-6 space-y-5">
          <div className="flex flex-col sm:flex-row items-center gap-5">
            <PlaylistCover
              name={playlistName}
              songs={songs}
              coverUrl={draft || undefined}
              className="w-36 h-36 shadow-xl"
              rounded="rounded-xl"
              iconSize={34}
            />
            <div className="flex-1 w-full space-y-3">
              <label className="w-full h-10 px-4 rounded-lg bg-surface hover:bg-surface-hover border border-line text-sm font-medium text-ink flex items-center justify-center gap-2 cursor-pointer transition-colors">
                <Upload size={15} className="text-accent" />
                Upload photo
                <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
              </label>

              <form onSubmit={applyUrl} className="flex gap-2">
                <div className="relative flex-1 min-w-0">
                  <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
                  <input
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Paste image URL"
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-canvas border border-line focus:border-accent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="h-9 px-3 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink shrink-0"
                >
                  Apply
                </button>
              </form>

              <button
                type="button"
                onClick={() => {
                  setDraft('');
                  setUrlInput('');
                  setError('');
                }}
                className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1.5"
              >
                <RotateCcw size={12} />
                Use auto song collage
              </button>
              {error && <p className="text-xs text-red-400">{error}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-ink-muted">Acoustic presets</p>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
              {COVER_PRESETS.map((preset) => {
                const selected = draft === `preset:${preset.id}`;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setDraft(`preset:${preset.id}`)}
                    title={preset.label}
                    style={{ background: preset.css }}
                    className={`aspect-square rounded-lg flex items-center justify-center transition-transform hover:scale-105 ${
                      selected ? 'ring-2 ring-accent ring-offset-2 ring-offset-sidebar' : ''
                    }`}
                  >
                    {selected && <Check size={16} className="text-white" strokeWidth={2.5} />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-line bg-canvas/50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft || undefined);
              onClose();
            }}
            className="px-5 py-2 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Check size={14} />
            Save cover
          </button>
        </div>
      </motion.div>
    </div>
  );
}
