import { useState, useRef, ChangeEvent, FormEvent } from 'react';
import { motion } from 'motion/react';
import {
  X, Upload, ArrowUp, ArrowDown, Trash2, Search, Loader2, Check,
  RefreshCw, ListMusic, Minimize2, Sparkles,
} from 'lucide-react';
import { ImportJobStatus, ImportPreviewItem, Song } from '../types';
import { formatSongDisplay, parseImportEntries } from '../utils/music';
import { Artwork } from './Artwork';

export interface BackgroundImportState {
  status: ImportJobStatus;
  tab: 'text' | 'youtube' | 'spotify';
  playlistName: string;
  artistFilter: string;
  textValue: string;
  youtubeUrl: string;
  spotifyUrl: string;
  current: number;
  total: number;
  currentLabel: string;
  preview: ImportPreviewItem[] | null;
  truncationNotice?: string;
}

interface ImportModalProps {
  job: BackgroundImportState;
  onUpdateJob: (patch: Partial<BackgroundImportState>) => void;
  onStartTextImport: () => void;
  onStartYoutubeImport: () => void;
  onCancelImport: () => void;
  onSavePartialImport?: () => void;
  onClearPreview: () => void;
  onClose: () => void;
  onCreatePlaylist: (name: string, songs: Song[]) => void;
  safeFetch: (url: string, options?: RequestInit) => Promise<any>;
  showToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
  isSpotifyAuthenticated: boolean;
  isSpotifyConfigured: boolean;
  spotifyPlaylists: any[];
  spotifyTracks: any[];
  selectedSpotifyPlaylist: any;
  isSpotifyPlaylistsLoading: boolean;
  isSpotifyTracksLoading: boolean;
  onConnectSpotify: () => void;
  onLogoutSpotify: () => void;
  onFetchSpotifyTracks: (pl: any) => void;
  onImportSpotifyPlaylist: () => void;
  onImportManualSpotify: (url: string) => void;
  spotifyError?: string;
}

export function ImportModal({
  job,
  onUpdateJob,
  onStartTextImport,
  onStartYoutubeImport,
  onCancelImport,
  onSavePartialImport,
  onClearPreview,
  onClose,
  onCreatePlaylist,
  safeFetch,
  showToast,
  isSpotifyAuthenticated,
  isSpotifyConfigured,
  spotifyPlaylists,
  spotifyTracks,
  selectedSpotifyPlaylist,
  isSpotifyPlaylistsLoading,
  isSpotifyTracksLoading,
  onConnectSpotify,
  onLogoutSpotify,
  onFetchSpotifyTracks,
  onImportSpotifyPlaylist,
  onImportManualSpotify,
  spotifyError = '',
}: ImportModalProps) {
  const [replacingIndex, setReplacingIndex] = useState<number | null>(null);
  const [replaceQuery, setReplaceQuery] = useState('');
  const [replaceResults, setReplaceResults] = useState<Song[]>([]);
  const [isReplacing, setIsReplacing] = useState(false);
  const [previewLimit, setPreviewLimit] = useState(100);
  const savingRef = useRef(false);

  const isRunning = job.status === 'running';
  const preview = job.preview;
  const parsedCount = parseImportEntries(job.textValue, job.artistFilter).length;
  const progressPct =
    job.total > 0 ? Math.min(100, Math.round((job.current / job.total) * 100)) : 0;

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '');
      const inferredName = job.playlistName.trim() || file.name.replace(/\.(txt|csv|tsv)$/i, '');
      const count = parseImportEntries(content, job.artistFilter).length;
      onUpdateJob({ textValue: content, playlistName: inferredName });
      showToast(`Loaded ${count} song${count === 1 ? '' : 's'} from ${file.name}`, 'success');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const moveItem = (idx: number, dir: 'up' | 'down') => {
    if (!preview) return;
    const nextIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= preview.length) return;
    const next = [...preview];
    const [item] = next.splice(idx, 1);
    next.splice(nextIdx, 0, item);
    onUpdateJob({ preview: next });
  };

  const removeItem = (idx: number) => {
    if (!preview) return;
    onUpdateJob({ preview: preview.filter((_, i) => i !== idx) });
  };

  const sortAlphabetically = () => {
    if (!preview) return;
    onUpdateJob({
      preview: [...preview].sort((a, b) => {
        const at = a.song ? formatSongDisplay(a.song).title : a.originalQuery;
        const bt = b.song ? formatSongDisplay(b.song).title : b.originalQuery;
        return at.localeCompare(bt);
      }),
    });
  };

  const runReplaceSearch = async (e: FormEvent) => {
    e.preventDefault();
    if (!replaceQuery.trim()) return;
    setIsReplacing(true);
    try {
      const data = await safeFetch('/api/import/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: replaceQuery.trim(),
          artistFilter: job.artistFilter.trim(),
        }),
      });
      const combined: Song[] = [];
      if (data.bestMatch) combined.push(data.bestMatch);
      if (Array.isArray(data.alternatives)) combined.push(...data.alternatives);
      setReplaceResults(combined);
    } catch {
      showToast('Search failed', 'error');
    } finally {
      setIsReplacing(false);
    }
  };

  const confirmImport = () => {
    if (!preview || savingRef.current) return;
    const songs = preview.map((p) => p.song).filter((s): s is Song => s !== null);
    if (songs.length === 0) {
      showToast('No matched songs to save', 'error');
      return;
    }
    savingRef.current = true;
    const name = job.playlistName.trim() || `Imported ${new Date().toLocaleDateString()}`;
    onCreatePlaylist(name, songs);
    onClearPreview();
    onClose();
    setTimeout(() => { savingRef.current = false; }, 500);
  };

  const confidenceBadge = (confidence?: number) => {
    if (typeof confidence !== 'number') return null;
    if (confidence >= 78) {
      return (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 tabular-nums shrink-0">
          {confidence}%
        </span>
      );
    }
    if (confidence >= 52) {
      return (
        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 tabular-nums shrink-0">
          {confidence}%
        </span>
      );
    }
    return (
      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-red-500/15 text-red-400 tabular-nums shrink-0">
        {confidence}%
      </span>
    );
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, y: 20, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.98 }}
        transition={{ duration: 0.18 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-2xl max-h-[90vh] bg-sidebar border border-line rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line shrink-0 gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-display font-semibold text-ink">Import playlist</h2>
            <p className="text-xs text-ink-muted truncate">
              {isRunning
                ? 'Running in the background — safe to close this window'
                : 'Weighted matching from text, CSV, YouTube, or Spotify'}
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {isRunning && (
              <button
                type="button"
                onClick={onClose}
                title="Minimize to background"
                aria-label="Run in background"
                className="h-8 px-2.5 rounded-lg text-xs font-medium text-ink-muted hover:text-ink hover:bg-white/[0.06] inline-flex items-center gap-1.5 transition-colors"
              >
                <Minimize2 size={13} />
                <span className="hidden sm:inline">Minimize</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={isRunning ? 'Close and keep running in background' : 'Close importer'}
              title={isRunning ? 'Keep running in background' : 'Close'}
              className="w-9 h-9 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Mode switch (only when not in preview and not running) */}
        {!preview && !isRunning && (
          <div className="px-6 pt-4 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 bg-canvas rounded-lg border border-line">
              {([
                { id: 'text', label: 'Text or CSV' },
                { id: 'youtube', label: 'YouTube' },
                { id: 'spotify', label: 'Spotify' },
              ] as const).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onUpdateJob({ tab: item.id })}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    job.tab === item.id ? 'bg-surface-hover text-ink' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6 space-y-4">
          {isRunning ? (
            <div className="py-10 px-4 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-accent/15 text-accent flex items-center justify-center mx-auto">
                <Loader2 size={24} className="animate-spin" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-display font-semibold text-ink tabular-nums">
                  {job.tab === 'youtube'
                    ? 'Loading playlist tracks...'
                    : `Matching song ${job.current} of ${job.total}`}
                </h3>
                {job.currentLabel && (
                  <p className="text-xs text-ink-muted max-w-md mx-auto truncate">
                    {job.currentLabel}
                  </p>
                )}
              </div>
              {job.total > 0 && (
                <div className="max-w-sm mx-auto space-y-2">
                  <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full bg-accent transition-all duration-300 rounded-full"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-ink-faint tabular-nums">
                    {progressPct}% complete · Weighted title, artist, duration &amp; audio check
                  </p>
                </div>
              )}
              <p className="text-xs text-ink-faint max-w-xs mx-auto leading-relaxed">
                Press <span className="text-ink font-medium">X</span> to keep browsing and listening — this will finish in the background.
              </p>
            </div>
          ) : preview ? (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  type="text"
                  value={job.playlistName}
                  onChange={(e) => onUpdateJob({ playlistName: e.target.value })}
                  placeholder="Playlist name"
                  className="flex-1 bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={sortAlphabetically}
                    className="px-3 py-2.5 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink whitespace-nowrap"
                  >
                    Sort A–Z
                  </button>
                  <button
                    type="button"
                    onClick={onClearPreview}
                    className="px-3 py-2.5 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink-muted hover:text-ink whitespace-nowrap"
                  >
                    Start over
                  </button>
                </div>
              </div>

              {job.truncationNotice && (
                <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed flex items-start justify-between gap-3">
                  <span>{job.truncationNotice}</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearPreview();
                      onUpdateJob({ tab: 'text', truncationNotice: '' });
                    }}
                    className="text-amber-300 font-semibold underline underline-offset-2 shrink-0"
                  >
                    Upload CSV
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted tabular-nums">
                <span>
                  {preview.filter((p) => p.song).length} matched · {preview.length} total
                  {preview.length > previewLimit ? ` (showing ${previewLimit})` : ''}
                </span>
                <span className="text-[11px] text-ink-faint">
                  Higher % = closer title, artist &amp; duration match
                </span>
              </div>

              <div className="divide-y divide-white/[0.06] border border-line rounded-xl overflow-hidden bg-canvas">
                {preview.slice(0, previewLimit).map((item, idx) => {
                  const info = item.song ? formatSongDisplay(item.song) : null;
                  return (
                    <div key={`${item.originalQuery}-${idx}`} className="flex items-center gap-3 px-3 py-2.5">
                      <Artwork
                        src={item.song?.thumbnail}
                        videoId={item.song?.id}
                        alt={info?.title || item.originalQuery}
                        className="w-10 h-10"
                        rounded="rounded-md"
                        iconSize={15}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <p className={`text-sm font-medium truncate ${info ? 'text-ink' : 'text-red-400'}`}>
                            {info ? info.title : `No match: ${item.originalQuery}`}
                          </p>
                          {confidenceBadge(item.confidence)}
                        </div>
                        <p className="text-xs text-ink-muted truncate">
                          {info
                            ? `${info.artist}${item.song?.duration ? ` · ${item.song.duration}` : ''}`
                            : 'Click search to pick manually'}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => moveItem(idx, 'up')}
                          disabled={idx === 0}
                          aria-label="Move up"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] disabled:opacity-25"
                        >
                          <ArrowUp size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveItem(idx, 'down')}
                          disabled={idx === preview.length - 1}
                          aria-label="Move down"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] disabled:opacity-25"
                        >
                          <ArrowDown size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReplacingIndex(idx);
                            setReplaceQuery(item.originalQuery);
                            setReplaceResults(item.alternatives || []);
                          }}
                          aria-label="Replace song match"
                          title="Swap match"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
                        >
                          <Search size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          aria-label="Remove item"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-red-400 hover:bg-red-500/10"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {preview.length > previewLimit && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setPreviewLimit((n) => n + 150)}
                    className="px-4 py-2 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
                  >
                    Show {Math.min(150, preview.length - previewLimit)} more
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewLimit(preview.length)}
                    className="px-4 py-2 rounded-lg bg-canvas hover:bg-surface border border-line text-xs font-medium text-ink-muted hover:text-ink"
                  >
                    Show all ({preview.length})
                  </button>
                </div>
              )}

              {replacingIndex !== null && (
                <div className="p-4 rounded-xl bg-surface border border-line space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-ink">
                      Pick a different match for &ldquo;{preview[replacingIndex]?.originalQuery}&rdquo;
                    </p>
                    <button
                      type="button"
                      onClick={() => setReplacingIndex(null)}
                      className="text-xs text-ink-muted hover:text-ink"
                    >
                      Close
                    </button>
                  </div>
                  <form onSubmit={runReplaceSearch} className="flex gap-2">
                    <input
                      type="text"
                      value={replaceQuery}
                      onChange={(e) => setReplaceQuery(e.target.value)}
                      className="flex-1 bg-canvas border border-line rounded-lg px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
                    />
                    <button
                      type="submit"
                      disabled={isReplacing}
                      className="px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-xs font-medium text-white whitespace-nowrap"
                    >
                      {isReplacing ? 'Searching' : 'Search'}
                    </button>
                  </form>
                  {replaceResults.length > 0 && (
                    <div className="max-h-48 overflow-y-auto custom-scrollbar divide-y divide-white/[0.06]">
                      {replaceResults.slice(0, 6).map((song) => {
                        const d = formatSongDisplay(song);
                        return (
                          <button
                            key={song.id}
                            type="button"
                            onClick={() => {
                              const next = preview.map((it, i) =>
                                i === replacingIndex ? { ...it, song, confidence: 100 } : it
                              );
                              onUpdateJob({ preview: next });
                              setReplacingIndex(null);
                              setReplaceResults([]);
                            }}
                            className="w-full flex items-center gap-3 py-2 px-1.5 hover:bg-white/[0.05] rounded-lg text-left"
                          >
                            <Artwork src={song.thumbnail} videoId={song.id} alt={d.title} className="w-9 h-9" rounded="rounded-md" />
                            <div className="flex-1 min-w-0">
                              <p className="text-xs font-medium text-ink truncate">{d.title}</p>
                              <p className="text-[11px] text-ink-muted truncate">{d.artist}</p>
                            </div>
                            <span className="text-[11px] text-ink-faint tabular-nums">{song.duration}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : job.tab === 'text' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-ink-muted block">Playlist name</label>
                  <input
                    type="text"
                    value={job.playlistName}
                    onChange={(e) => onUpdateJob({ playlistName: e.target.value })}
                    placeholder="Late night drive"
                    className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-ink-muted block">Artist filter (optional)</label>
                  <input
                    type="text"
                    value={job.artistFilter}
                    onChange={(e) => onUpdateJob({ artistFilter: e.target.value })}
                    placeholder="Prefer songs by this artist"
                    className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              <label className="flex items-center gap-3 p-3.5 rounded-xl bg-canvas border border-dashed border-line hover:border-white/25 cursor-pointer transition-colors">
                <Upload size={18} className="text-ink-muted shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-ink">Upload a .txt, .csv, or .tsv file</p>
                  <p className="text-xs text-ink-muted">
                    Supports Spotify CSV exports (with duration matching), track lists, and Artist - Title
                  </p>
                </div>
                <input type="file" accept=".txt,.csv,.tsv" onChange={handleFileUpload} className="hidden" />
              </label>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-ink-muted block">Or paste song titles (one per line)</label>
                  {parsedCount > 0 && (
                    <span className="text-[11px] text-ink-faint tabular-nums">
                      {parsedCount} track{parsedCount === 1 ? '' : 's'} detected
                    </span>
                  )}
                </div>
                <textarea
                  value={job.textValue}
                  onChange={(e) => onUpdateJob({ textValue: e.target.value })}
                  rows={6}
                  placeholder={"Morgan Wallen - Last Night\nZach Bryan - Something in the Orange\nLuke Combs - Fast Car"}
                  className="w-full bg-canvas border border-line rounded-xl px-3.5 py-3 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent resize-none"
                />
              </div>

              <div className="flex items-start gap-2 text-[11.5px] text-ink-faint bg-canvas border border-line rounded-xl px-3.5 py-2.5">
                <Sparkles size={13} className="text-accent shrink-0 mt-0.5" />
                <span>
                  Matches weigh exact title, artist, track length, and official audio — filtering out karaoke, covers, slowed edits, and remixes automatically. Zero AI used.
                </span>
              </div>
            </div>
          ) : job.tab === 'youtube' ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-ink-muted block">Playlist name (optional)</label>
                <input
                  type="text"
                  value={job.playlistName}
                  onChange={(e) => onUpdateJob({ playlistName: e.target.value })}
                  placeholder="My imported playlist"
                  className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-ink-muted block">YouTube playlist link or ID</label>
                <input
                  type="text"
                  value={job.youtubeUrl}
                  onChange={(e) => onUpdateJob({ youtubeUrl: e.target.value })}
                  placeholder="https://www.youtube.com/playlist?list=..."
                  className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                />
                <p className="text-xs text-ink-faint">Non-song videos and mixes are filtered out automatically.</p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-canvas border border-line space-y-3">
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-ink">Free public Spotify link transfer</p>
                  <p className="text-xs text-ink-muted">
                    Works with any public playlist, album, or song link — no Spotify Premium or API keys needed. Runs in the background with weighted duration matching.
                  </p>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={job.spotifyUrl}
                    onChange={(e) => onUpdateJob({ spotifyUrl: e.target.value })}
                    placeholder="https://open.spotify.com/playlist/..."
                    className="flex-1 bg-sidebar border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    disabled={!job.spotifyUrl.trim()}
                    onClick={() => onImportManualSpotify(job.spotifyUrl)}
                    className="px-4 py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-xs font-medium text-white whitespace-nowrap shrink-0 disabled:opacity-40"
                  >
                    Import free
                  </button>
                </div>
              </div>

              <div className="pt-3 border-t border-line space-y-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-medium text-ink">Private playlists &amp; Liked Songs</p>
                  <p className="text-[11.5px] text-ink-faint">
                    Spotify restricts direct account-login API access to approved developer apps (and may require Premium on the app owner&apos;s account). To transfer private playlists free anytime, export a CSV (e.g. via Exportify) and upload it under <button type="button" onClick={() => onUpdateJob({ tab: 'text' })} className="text-accent hover:underline">Text or CSV</button>.
                  </p>
                </div>
                {spotifyError && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100 space-y-1.5">
                    <p className="leading-relaxed">{spotifyError}</p>
                    <button
                      type="button"
                      onClick={() => onUpdateJob({ tab: 'text' })}
                      className="text-amber-300 font-medium hover:underline"
                    >
                      Switch to Text or CSV importer →
                    </button>
                  </div>
                )}
                {!isSpotifyConfigured ? (
                  <p className="text-xs text-ink-muted">
                    Direct Spotify OAuth isn&apos;t configured for this workspace — use the free link importer above or CSV upload.
                  </p>
                ) : !isSpotifyAuthenticated ? (
                  <button
                    type="button"
                    onClick={onConnectSpotify}
                    className="w-full py-2.5 rounded-lg bg-surface hover:bg-surface-hover border border-line text-sm font-medium text-ink flex items-center justify-center gap-2 transition-colors"
                  >
                    <RefreshCw size={15} />
                    Connect Spotify account
                  </button>
                ) : (
                  <>
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-ink-muted">Your Spotify playlists</p>
                      <button type="button" onClick={onLogoutSpotify} className="text-xs text-ink-faint hover:text-ink">
                        Disconnect
                      </button>
                    </div>
                    {isSpotifyPlaylistsLoading ? (
                      <div className="flex items-center gap-2 text-xs text-ink-muted py-4">
                        <Loader2 size={14} className="animate-spin" />
                        Loading playlists
                      </div>
                    ) : spotifyPlaylists.length === 0 ? (
                      <p className="text-xs text-ink-faint py-3">
                        No playlists found on this Spotify account.
                      </p>
                    ) : (
                      <div className="max-h-48 overflow-y-auto custom-scrollbar divide-y divide-white/[0.06] border border-line rounded-xl bg-canvas">
                        {spotifyPlaylists.map((pl: any) => (
                          <button
                            key={pl.id}
                            type="button"
                            onClick={() => onFetchSpotifyTracks(pl)}
                            className={`w-full flex items-center gap-3 p-2.5 text-left transition-colors ${
                              selectedSpotifyPlaylist?.id === pl.id ? 'bg-white/[0.06]' : 'hover:bg-white/[0.04]'
                            }`}
                          >
                            <ListMusic size={16} className="text-ink-muted shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-medium text-ink truncate">{pl.name}</p>
                              <p className="text-xs text-ink-faint tabular-nums">{pl.tracks?.total || 0} tracks</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                    {selectedSpotifyPlaylist && (
                      <button
                        type="button"
                        disabled={isSpotifyTracksLoading || spotifyTracks.length === 0}
                        onClick={() => {
                          onImportSpotifyPlaylist();
                          onClose();
                        }}
                        className="w-full py-2.5 rounded-lg bg-accent hover:bg-accent-hover text-sm font-medium text-white disabled:opacity-50"
                      >
                        {isSpotifyTracksLoading ? 'Loading tracks' : `Import "${selectedSpotifyPlaylist.name}"`}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer action */}
        <div className="px-6 py-4 border-t border-line shrink-0 flex items-center justify-between gap-2.5 bg-sidebar">
          {isRunning ? (
            <>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onCancelImport}
                  className="px-3.5 py-2 rounded-lg text-sm font-medium text-red-400 hover:bg-red-500/10 transition-colors"
                >
                  Cancel
                </button>
                {onSavePartialImport && job.current > 0 && job.tab !== 'youtube' && (
                  <button
                    type="button"
                    onClick={onSavePartialImport}
                    className="px-3.5 py-2 rounded-lg text-xs font-medium text-accent hover:bg-accent/10 border border-accent/30 transition-colors"
                  >
                    Stop &amp; review ({job.current})
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-lg bg-surface hover:bg-surface-hover border border-line text-sm font-medium text-ink transition-colors"
              >
                Run in background
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg text-sm font-medium text-ink-muted hover:text-ink transition-colors"
              >
                Close
              </button>
              {preview ? (
                <button
                  type="button"
                  onClick={confirmImport}
                  className="px-5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-sm font-medium text-white flex items-center gap-1.5 transition-colors"
                >
                  <Check size={15} />
                  Save playlist
                </button>
              ) : job.tab === 'text' ? (
                <button
                  type="button"
                  disabled={!job.textValue.trim()}
                  onClick={onStartTextImport}
                  className="px-5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-sm font-medium text-white disabled:opacity-40 transition-colors"
                >
                  Start matching
                </button>
              ) : job.tab === 'youtube' ? (
                <button
                  type="button"
                  disabled={!job.youtubeUrl.trim()}
                  onClick={onStartYoutubeImport}
                  className="px-5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-sm font-medium text-white disabled:opacity-40 transition-colors"
                >
                  Load playlist
                </button>
              ) : null}
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
