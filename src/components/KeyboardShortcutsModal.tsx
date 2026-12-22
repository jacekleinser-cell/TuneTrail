import { motion } from 'motion/react';
import { X, Keyboard } from 'lucide-react';

interface KeyboardShortcutsModalProps {
  onClose: () => void;
}

const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['Space'], label: 'Play or pause current song' },
  { keys: ['←', '→'], label: 'Seek backward / forward 10s' },
  { keys: ['Shift', '←/→'], label: 'Previous / next song' },
  { keys: ['↑', '↓'], label: 'Volume up / down' },
  { keys: ['M'], label: 'Mute or unmute' },
  { keys: ['L'], label: 'Like or unlike current song' },
  { keys: ['S'], label: 'Toggle shuffle' },
  { keys: ['R'], label: 'Toggle repeat' },
  { keys: ['/'], label: 'Jump to search bar' },
  { keys: ['?'], label: 'Show keyboard shortcuts' },
  { keys: ['Esc'], label: 'Close open dialog' },
];

export function KeyboardShortcutsModal({ onClose }: KeyboardShortcutsModalProps) {
  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-sidebar border border-line rounded-2xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Keyboard size={18} className="text-accent" />
            <h2 className="text-base font-display font-bold text-ink">Keyboard shortcuts</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 divide-y divide-white/[0.05]">
          {SHORTCUTS.map((item) => (
            <div key={item.label} className="flex items-center justify-between gap-4 py-2.5">
              <span className="text-xs text-ink-muted">{item.label}</span>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="px-2 py-0.5 rounded-md bg-canvas border border-line text-[11px] font-medium text-ink tabular-nums"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </motion.div>
    </div>
  );
}
