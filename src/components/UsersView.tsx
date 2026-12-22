import { useMemo, useState } from 'react';
import { Search, ArrowLeft, Play, Trash2, Users as UsersIcon } from 'lucide-react';
import { Playlist, Song } from '../types';
import { PlaylistCover } from './PlaylistCover';

export interface CommunityUserPlaylist {
  id: string;
  userId?: string;
  username?: string;
  title?: string;
  description?: string;
  songs?: Song[];
  songCount?: number;
  chunkCount?: number;
  coverUrl?: string;
}

interface UsersViewProps {
  publicPlaylists: CommunityUserPlaylist[];
  currentUserId?: string;
  onOpenPlaylist: (pl: Playlist, meta?: CommunityUserPlaylist) => void;
  onPlayPlaylist: (songs: Song[]) => void;
  onDeletePublicPlaylist?: (pl: CommunityUserPlaylist) => void;
  onRefresh: () => void;
}

interface UserProfileSummary {
  key: string;
  username: string;
  playlists: CommunityUserPlaylist[];
  totalSongs: number;
}

export function UsersView({
  publicPlaylists,
  currentUserId,
  onOpenPlaylist,
  onPlayPlaylist,
  onDeletePublicPlaylist,
  onRefresh,
}: UsersViewProps) {
  const [search, setSearch] = useState('');
  const [selectedUserKey, setSelectedUserKey] = useState<string | null>(null);

  const users = useMemo<UserProfileSummary[]>(() => {
    const map = new Map<string, UserProfileSummary>();
    for (const pl of publicPlaylists || []) {
      const name = String(pl.username || 'Listener').trim() || 'Listener';
      const key = pl.userId ? `uid:${pl.userId}` : `name:${name.toLowerCase()}`;
      const existing = map.get(key) || { key, username: name, playlists: [], totalSongs: 0 };
      existing.playlists.push(pl);
      existing.totalSongs += typeof pl.songCount === 'number' ? pl.songCount : (Array.isArray(pl.songs) ? pl.songs.length : 0);
      map.set(key, existing);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.playlists.length - a.playlists.length || b.totalSongs - a.totalSongs
    );
  }, [publicPlaylists]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.username.toLowerCase().includes(q) ||
        u.playlists.some((p) => String(p.title || '').toLowerCase().includes(q))
    );
  }, [users, search]);

  const activeUser = selectedUserKey
    ? users.find((u) => u.key === selectedUserKey) || null
    : null;

  if (activeUser) {
    return (
      <div className="space-y-6 pb-8">
        <button
          type="button"
          onClick={() => setSelectedUserKey(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft size={15} />
          All users
        </button>

        <div className="flex items-center gap-5 pb-6 border-b border-line">
          <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-surface border border-line flex items-center justify-center text-3xl font-display font-bold text-accent shrink-0">
            {activeUser.username.slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">User profile</p>
            <h1 className="text-3xl sm:text-4xl font-display font-bold text-ink truncate">
              {activeUser.username}
            </h1>
            <p className="text-xs text-ink-muted mt-1 tabular-nums">
              {activeUser.playlists.length} public playlist{activeUser.playlists.length === 1 ? '' : 's'} · {activeUser.totalSongs} songs
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
          {activeUser.playlists.map((pl) => {
            const songs = Array.isArray(pl.songs) ? pl.songs : [];
            const title = String(pl.title || 'Untitled playlist');
            const isMine = Boolean(currentUserId && pl.userId && pl.userId === currentUserId);
            return (
              <div key={pl.id} className="group space-y-2.5 min-w-0">
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist({ name: title, songs, coverUrl: pl.coverUrl }, pl)}
                    className="w-full block text-left"
                  >
                    <PlaylistCover
                      name={title}
                      songs={songs}
                      coverUrl={pl.coverUrl}
                      className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                      rounded="rounded-xl"
                      iconSize={28}
                    />
                  </button>
                  {isMine && onDeletePublicPlaylist && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeletePublicPlaylist(pl);
                      }}
                      aria-label={`Remove ${title} from profile`}
                      title="Remove from profile"
                      className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/70 hover:bg-red-600 text-white/90 hover:text-white flex items-center justify-center shadow-lg transition-colors opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  {songs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onPlayPlaylist(songs)}
                      aria-label={`Play ${title}`}
                      className="absolute bottom-2.5 right-2.5 w-10 h-10 rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center shadow-xl opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all"
                    >
                      <Play size={16} className="fill-white translate-x-[1px]" />
                    </button>
                  )}
                </div>
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onOpenPlaylist({ name: title, songs, coverUrl: pl.coverUrl }, pl)}
                    className="text-sm font-semibold text-ink hover:underline truncate block max-w-full text-left"
                  >
                    {title}
                  </button>
                  <p className="text-xs text-ink-muted tabular-nums">
                    {typeof pl.songCount === 'number' ? pl.songCount : songs.length} songs
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
        <div>
          <h1 className="text-3xl font-display font-bold text-ink">Users</h1>
          <p className="text-sm text-ink-muted mt-1">
            Browse listeners sharing public playlists on Tune Trail.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="h-9 px-4 rounded-full bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink self-start sm:self-auto"
        >
          Refresh
        </button>
      </div>

      <div className="relative max-w-md">
        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search users or playlist titles..."
          className="w-full h-10 pl-10 pr-4 rounded-full bg-surface border border-line focus:border-accent text-sm text-ink placeholder:text-ink-faint focus:outline-none"
        />
      </div>

      {filteredUsers.length === 0 ? (
        <div className="py-20 text-center space-y-2 text-ink-muted">
          <UsersIcon size={28} className="mx-auto text-ink-faint" />
          <p className="text-sm font-medium text-ink">
            {users.length === 0 ? 'No shared playlists yet' : 'No matching users'}
          </p>
          <p className="text-xs text-ink-faint max-w-xs mx-auto">
            {users.length === 0
              ? 'Open any playlist you made and tap the globe icon to share it here.'
              : 'Try searching a different username.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredUsers.map((u) => {
            const sampleSongs = u.playlists.flatMap((p) => (Array.isArray(p.songs) ? p.songs : [])).slice(0, 4);
            return (
              <button
                key={u.key}
                type="button"
                onClick={() => setSelectedUserKey(u.key)}
                className="group flex items-center gap-4 p-4 rounded-2xl bg-surface hover:bg-surface-hover border border-line transition-colors text-left"
              >
                <div className="relative w-16 h-16 shrink-0">
                  <PlaylistCover
                    name={u.username}
                    songs={sampleSongs}
                    coverUrl={u.playlists[0]?.coverUrl}
                    className="w-16 h-16"
                    rounded="rounded-full"
                    iconSize={20}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-display font-semibold text-ink group-hover:text-accent truncate transition-colors">
                    {u.username}
                  </p>
                  <p className="text-xs text-ink-muted tabular-nums mt-0.5">
                    {u.playlists.length} playlist{u.playlists.length === 1 ? '' : 's'} · {u.totalSongs} songs
                  </p>
                  <p className="text-[11.5px] text-ink-faint truncate mt-1">
                    {u.playlists.slice(0, 2).map((p) => p.title).filter(Boolean).join(' · ')}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
