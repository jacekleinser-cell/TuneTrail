import { motion } from 'motion/react';
import { X, Upload, Sparkles, User, LogOut, Check, BarChart3, Keyboard, Download, Lock } from 'lucide-react';
import { ACCENT_THEMES, AppSettings, SortOption, TasteProfile } from '../types';
import { BrandLogo } from './BrandLogo';

interface SettingsModalProps {
  settings: AppSettings;
  tasteProfile: TasteProfile;
  userEmail: string | null;
  userName: string | null;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onEditTaste: () => void;
  onOpenImport: () => void;
  onOpenStats?: () => void;
  onOpenShortcuts?: () => void;
  onExportLibrary?: () => void;
  onOpenAuth: () => void;
  onSignOut: () => void;
  onClose: () => void;
}

const SORT_LABELS: { id: SortOption; label: string }[] = [
  { id: 'default', label: 'Default order' },
  { id: 'title-asc', label: 'Title (A–Z)' },
  { id: 'title-desc', label: 'Title (Z–A)' },
  { id: 'artist-asc', label: 'Artist (A–Z)' },
  { id: 'duration-asc', label: 'Duration (shortest)' },
  { id: 'duration-desc', label: 'Duration (longest)' },
];

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="w-full flex items-center justify-between gap-4 py-3 text-left"
    >
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-ink">{label}</p>
        <p className="text-xs text-ink-muted">{description}</p>
      </div>
      <div
        className={`w-10 h-6 rounded-full p-0.5 shrink-0 transition-colors ${
          checked ? 'bg-accent' : 'bg-white/[0.12]'
        }`}
      >
        <div
          className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </div>
    </button>
  );
}

export function SettingsModal({
  settings,
  tasteProfile,
  userEmail,
  userName,
  onUpdate,
  onEditTaste,
  onOpenImport,
  onOpenStats,
  onOpenShortcuts,
  onExportLibrary,
  onOpenAuth,
  onSignOut,
  onClose,
}: SettingsModalProps) {
  return (
    <div className="fixed inset-0 z-[105] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        className="w-full max-w-xl max-h-[88vh] bg-sidebar border border-line rounded-2xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-line flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <BrandLogo size="sm" showWordmark={false} />
            <div>
              <h2 className="text-lg font-display font-bold text-ink">Settings</h2>
              <p className="text-xs text-ink-muted">Customize Tune Trail</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-6 space-y-6">
          {/* Account & Public Creator Name */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Account</h3>
            <div className="p-4 rounded-xl bg-surface border border-line space-y-3">
              {userEmail ? (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-accent/15 text-accent flex items-center justify-center shrink-0">
                        <User size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{settings.displayName || userName || 'Listener'}</p>
                        <p className="text-xs text-ink-muted truncate">{userEmail}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSignOut();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-line text-xs font-medium text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1.5 shrink-0"
                    >
                      <LogOut size={13} />
                      Sign out
                    </button>
                  </div>
                  <div className="pt-2 border-t border-line space-y-1.5">
                    <label className="text-[11px] font-medium text-ink-muted block">
                      Creator name (used when others search your public playlists)
                    </label>
                    <input
                      type="text"
                      value={settings.displayName}
                      onChange={(e) => onUpdate({ displayName: e.target.value })}
                      placeholder={userName || 'Your display name'}
                      className="w-full h-9 px-3 rounded-lg bg-canvas border border-line focus:border-accent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-ink">Not signed in</p>
                    <p className="text-xs text-ink-muted">Sign in to like songs, create playlists, and sync.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuth();
                    }}
                    className="h-9 px-4 rounded-lg bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    Sign in
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Accent Theme */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Theme accent</h3>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {ACCENT_THEMES.map((theme) => {
                const active = settings.accent === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => onUpdate({ accent: theme.id })}
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border transition-colors ${
                      active ? 'bg-white/[0.08] border-white/25' : 'bg-surface border-line hover:bg-surface-hover'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center"
                      style={{ backgroundColor: theme.color }}
                    >
                      {active && <Check size={13} className="text-white" />}
                    </span>
                    <span className="text-[11px] font-medium text-ink-muted">{theme.label}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Music Taste */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Music taste</h3>
            <div className="p-4 rounded-xl bg-surface border border-line flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">Top artists & genres</p>
                <p className="text-xs text-ink-muted truncate">
                  {tasteProfile.artists.length > 0
                    ? tasteProfile.artists.map((a) => a.name).join(', ')
                    : 'Not customized yet'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditTaste();
                }}
                className="h-9 px-3.5 rounded-lg bg-canvas hover:bg-white/[0.06] border border-line text-xs font-medium text-ink inline-flex items-center gap-1.5 shrink-0"
              >
                <Sparkles size={13} className="text-accent" />
                Edit taste
              </button>
            </div>
          </section>

          {/* Playback & Interface */}
          <section className="space-y-1 divide-y divide-white/[0.05]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint pb-2">
              Playback & display
            </h3>
            <ToggleRow
              label="Sidebar open on startup"
              description="Keep the left navigation sidebar closed when opening Tune Trail."
              checked={settings.sidebarOpenOnStart}
              onChange={(v) => onUpdate({ sidebarOpenOnStart: v })}
            />
            <ToggleRow
              label="Compact track rows"
              description="Show tighter rows to fit more songs on screen."
              checked={settings.compactRows}
              onChange={(v) => onUpdate({ compactRows: v })}
            />
            <ToggleRow
              label="Auto-open lyrics panel"
              description="Show lyrics automatically whenever you start a song on desktop."
              checked={settings.autoOpenLyrics}
              onChange={(v) => onUpdate({ autoOpenLyrics: v })}
            />
            <ToggleRow
              label="Show full lyrics by default"
              description="Open the full formatted song text instead of line-by-line synced view."
              checked={settings.preferFullLyrics}
              onChange={(v) => onUpdate({ preferFullLyrics: v })}
            />
            <ToggleRow
              label="Duplicate song warnings"
              description="Warn before adding a song that is already inside a playlist."
              checked={settings.warnDuplicates}
              onChange={(v) => onUpdate({ warnDuplicates: v })}
            />
            <ToggleRow
              label="Autoplay similar songs"
              description="Keep the music going when your queue finishes."
              checked={settings.autoplaySimilar}
              onChange={(v) => onUpdate({ autoplaySimilar: v })}
            />
          </section>

          {/* Default Sort Order */}
          <section className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Default playlist sort</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SORT_LABELS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdate({ defaultSort: opt.id })}
                  className={`px-3 py-2 rounded-lg border text-xs font-medium text-left transition-colors ${
                    settings.defaultSort === opt.id
                      ? 'bg-accent/15 border-accent text-ink'
                      : 'bg-surface border-line text-ink-muted hover:text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </section>

          {/* Tools & Shortcuts */}
          <section className="space-y-2.5 pt-2 border-t border-line">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Tools</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {onOpenStats && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenStats();
                  }}
                  className="h-10 px-3 rounded-xl bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <BarChart3 size={14} className="text-accent" />
                  Listening stats
                </button>
              )}
              {onOpenShortcuts && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenShortcuts();
                  }}
                  className="h-10 px-3 rounded-xl bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Keyboard size={14} className="text-ink-muted" />
                  Shortcuts
                </button>
              )}
              {onExportLibrary && (
                <button
                  type="button"
                  onClick={() => {
                    onExportLibrary();
                  }}
                  className="h-10 px-3 rounded-xl bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Download size={14} className="text-ink-muted" />
                  Backup JSON
                </button>
              )}
            </div>
          </section>

          {/* Hidden-away Transfer & Import (login required) */}
          <section className="space-y-3 pt-2 border-t border-line">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-faint">Transfer playlists</h3>
            <div className="p-4 rounded-xl bg-surface border border-line flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink flex items-center gap-1.5">
                  Import from Spotify, YouTube, or CSV
                  {!userEmail && <Lock size={12} className="text-ink-faint shrink-0" />}
                </p>
                <p className="text-xs text-ink-muted">
                  {userEmail
                    ? 'Free public Spotify link, text/CSV upload, or YouTube playlist.'
                    : 'Sign in required before uploading or importing playlists.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenImport();
                }}
                className="h-9 px-3.5 rounded-lg bg-canvas hover:bg-white/[0.06] border border-line text-xs font-medium text-ink inline-flex items-center gap-1.5 shrink-0"
              >
                <Upload size={13} />
                {userEmail ? 'Open' : 'Sign in'}
              </button>
            </div>
          </section>
        </div>
      </motion.div>
    </div>
  );
}
