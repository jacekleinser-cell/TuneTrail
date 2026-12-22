import { Playlist, Song } from '../types';
import { db, doc, collection, getDocs, writeBatch, Timestamp, deleteDoc, query, where } from '../firebase';

export const SONG_CHUNK_SIZE = 350;
export const PUBLIC_INLINE_SONG_LIMIT = 400;

/** Compact a song to only the fields Tune Trail needs so chunks stay lightweight (~200 B/song). */
export function compactSong(song: Song): Song {
  const out: Song = {
    id: String(song.id || ''),
    title: String(song.title || '').slice(0, 200),
    thumbnail: String(song.thumbnail || '').slice(0, 400),
    uploaderName: String(song.uploaderName || '').slice(0, 120),
    duration: song.duration ?? '',
  };
  if (typeof song.durationSeconds === 'number' && Number.isFinite(song.durationSeconds)) {
    out.durationSeconds = Math.round(song.durationSeconds);
  }
  if (typeof song.addedAt === 'number' && Number.isFinite(song.addedAt)) {
    out.addedAt = song.addedAt;
  }
  return out;
}

/** Deterministic safe Firestore doc ID for a playlist name. */
export function playlistDocId(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'playlist';
  // Append tiny deterministic hash so names differing only by case/symbols stay distinct
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
  }
  const h = Math.abs(hash).toString(36).slice(0, 8);
  return `${slug}-${h}`;
}

/** Deduplicate playlists by trimmed lowercase name (keeps the entry with the most songs / latest metadata). */
export function dedupePlaylistsByName(list: Playlist[]): Playlist[] {
  const byKey = new Map<string, Playlist>();
  for (const pl of Array.isArray(list) ? list : []) {
    if (!pl || typeof pl.name !== 'string') continue;
    const trimmed = pl.name.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...pl, name: trimmed });
      continue;
    }
    const existingLen = Array.isArray(existing.songs) ? existing.songs.length : 0;
    const nextLen = Array.isArray(pl.songs) ? pl.songs.length : 0;
    const winner = nextLen > existingLen ? pl : existing;
    byKey.set(key, {
      ...winner,
      name: trimmed,
      coverUrl: winner.coverUrl || existing.coverUrl || pl.coverUrl,
      isPublic: winner.isPublic ?? existing.isPublic ?? pl.isPublic,
      publicId: winner.publicId || existing.publicId || pl.publicId,
    });
  }
  return Array.from(byKey.values());
}

function splitChunks<T>(arr: T[], size = SONG_CHUNK_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

/** Save all user playlists into chunked Firestore subcollections (supports 2,000–20,000+ songs per playlist). */
export async function saveChunkedUserLibrary(
  uid: string,
  username: string,
  likedSongs: Song[],
  playlists: Playlist[],
  favoriteArtists: { name: string; thumbnail: string }[],
  tasteProfile: any
): Promise<void> {
  const compactLiked = likedSongs.map(compactSong);
  const inlineLiked = compactLiked.length <= 450;

  // Read existing playlist doc IDs so deleted playlists are cleaned up
  const plColRef = collection(db, 'users', uid, 'playlists');
  const existingPlSnap = await getDocs(plColRef).catch(() => null);
  const keepIds = new Set<string>();

  const now = Timestamp.now();
  const uniquePlaylists = dedupePlaylistsByName(playlists);

  // Save each playlist + its song chunks (batched in groups well under Firestore's 500-op batch limit)
  for (const pl of uniquePlaylists) {
    const id = playlistDocId(pl.name);
    keepIds.add(id);
    const compactSongs = (pl.songs || []).map(compactSong);
    const chunks = splitChunks(compactSongs, SONG_CHUNK_SIZE);

    const metaRef = doc(db, 'users', uid, 'playlists', id);
    const metaPayload: Record<string, any> = {
      id,
      name: pl.name.slice(0, 140),
      songCount: compactSongs.length,
      chunkCount: chunks.length,
      updatedAt: now,
    };
    if (typeof pl.createdAt === 'number' && Number.isFinite(pl.createdAt)) {
      metaPayload.createdAt = pl.createdAt;
    }
    if (pl.coverUrl && pl.coverUrl.length <= 340000) {
      metaPayload.coverUrl = pl.coverUrl;
    }
    if (typeof pl.isPublic === 'boolean') {
      metaPayload.isPublic = pl.isPublic;
    }
    if (typeof pl.publicId === 'string' && pl.publicId.length > 0 && pl.publicId.length <= 120 && /^[a-zA-Z0-9_\-]+$/.test(pl.publicId)) {
      metaPayload.publicId = pl.publicId;
    }

    const batch = writeBatch(db);
    batch.set(metaRef, metaPayload);
    for (let i = 0; i < chunks.length; i++) {
      batch.set(doc(db, 'users', uid, 'playlists', id, 'chunks', `c_${i}`), {
        index: i,
        songs: chunks[i],
      });
    }
    await batch.commit();

    // Clean up any stale trailing chunks if playlist shrank
    try {
      const existingChunks = await getDocs(collection(db, 'users', uid, 'playlists', id, 'chunks'));
      const stale = existingChunks.docs.filter((d) => {
        const m = d.id.match(/^c_(\d+)$/);
        return !m || Number(m[1]) >= chunks.length;
      });
      if (stale.length > 0) {
        const delBatch = writeBatch(db);
        stale.forEach((d) => delBatch.delete(d.ref));
        await delBatch.commit();
      }
    } catch {}
  }

  // Delete playlists removed locally
  if (existingPlSnap) {
    for (const d of existingPlSnap.docs) {
      if (!keepIds.has(d.id)) {
        try {
          const oldChunks = await getDocs(collection(db, 'users', uid, 'playlists', d.id, 'chunks'));
          const delBatch = writeBatch(db);
          oldChunks.docs.forEach((c) => delBatch.delete(c.ref));
          delBatch.delete(d.ref);
          await delBatch.commit();
        } catch {}
      }
    }
  }

  // Save liked songs inline if small, otherwise chunk into liked_chunks
  let likedChunkCount = 0;
  if (!inlineLiked) {
    const likedChunks = splitChunks(compactLiked, SONG_CHUNK_SIZE);
    likedChunkCount = likedChunks.length;
    const batch = writeBatch(db);
    for (let i = 0; i < likedChunks.length; i++) {
      batch.set(doc(db, 'users', uid, 'liked_chunks', `c_${i}`), {
        index: i,
        songs: likedChunks[i],
      });
    }
    await batch.commit();
  }

  // Save lightweight user index doc (never exceeds Firestore's 1 MiB cap!)
  const userBatch = writeBatch(db);
  userBatch.set(
    doc(db, 'users', uid),
    {
      uid,
      username: username.slice(0, 100),
      likedSongs: inlineLiked ? compactLiked : [],
      likedChunkCount,
      playlists: [],
      playlistStorage: 'chunked',
      favoriteArtists: favoriteArtists.slice(0, 500),
      tasteProfile,
      updatedAt: now,
    },
    { merge: true }
  );
  await userBatch.commit();
}

/** Load chunked user playlists (with seamless legacy fallback if inline playlists exist on users/{uid}). */
export async function loadChunkedUserLibrary(
  uid: string,
  userData: any
): Promise<{ playlists: Playlist[]; likedSongs: Song[] }> {
  let playlists: Playlist[] = [];

  if (userData?.playlistStorage === 'chunked') {
    const metaSnap = await getDocs(collection(db, 'users', uid, 'playlists'));
    const loaded = await Promise.all(
      metaSnap.docs.map(async (metaDoc) => {
        const meta = metaDoc.data();
        const chunkSnap = await getDocs(collection(db, 'users', uid, 'playlists', metaDoc.id, 'chunks'));
        const ordered = chunkSnap.docs
          .map((d) => d.data())
          .sort((a: any, b: any) => (a.index || 0) - (b.index || 0));
        const songs = ordered.flatMap((c: any) => (Array.isArray(c.songs) ? c.songs : []));
        return {
          name: String(meta.name || 'Playlist'),
          songs,
          createdAt: typeof meta.createdAt === 'number' ? meta.createdAt : undefined,
          coverUrl: typeof meta.coverUrl === 'string' && meta.coverUrl ? meta.coverUrl : undefined,
          isPublic: typeof meta.isPublic === 'boolean' ? meta.isPublic : undefined,
          publicId: typeof meta.publicId === 'string' && meta.publicId ? meta.publicId : undefined,
        } as Playlist;
      })
    );
    playlists = loaded.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } else if (Array.isArray(userData?.playlists)) {
    playlists = userData.playlists;
  }

  let likedSongs: Song[] = Array.isArray(userData?.likedSongs) ? userData.likedSongs : [];
  if (typeof userData?.likedChunkCount === 'number' && userData.likedChunkCount > 0) {
    const chunkSnap = await getDocs(collection(db, 'users', uid, 'liked_chunks'));
    const ordered = chunkSnap.docs
      .map((d) => d.data())
      .sort((a: any, b: any) => (a.index || 0) - (b.index || 0));
    likedSongs = ordered.flatMap((c: any) => (Array.isArray(c.songs) ? c.songs : []));
  }

  return { playlists, likedSongs };
}

/** Publish a public playlist of ANY size (inline <= 400 songs, extra songs stored in chunks subcollection). */
export async function savePublicPlaylistWithChunks(
  playlistId: string,
  userId: string,
  username: string,
  pl: Playlist
): Promise<void> {
  const compactSongs = (pl.songs || []).map(compactSong);
  const inlineSongs = compactSongs.slice(0, PUBLIC_INLINE_SONG_LIMIT);
  const overflow = compactSongs.slice(PUBLIC_INLINE_SONG_LIMIT);
  const extraChunks = overflow.length > 0 ? splitChunks(overflow, SONG_CHUNK_SIZE) : [];

  const metaRef = doc(db, 'public_playlists', playlistId);
  const metaData: Record<string, any> = {
    id: playlistId,
    userId,
    username: username.slice(0, 100),
    title: pl.name.slice(0, 120),
    description: `${compactSongs.length} songs by ${username}`.slice(0, 300),
    songs: inlineSongs,
    songCount: compactSongs.length,
    chunkCount: extraChunks.length,
    createdAt: Timestamp.now(),
  };
  if (pl.coverUrl && pl.coverUrl.length <= 340000) {
    metaData.coverUrl = pl.coverUrl;
  }

  const metaBatch = writeBatch(db);
  metaBatch.set(metaRef, metaData);
  await metaBatch.commit();

  if (extraChunks.length > 0) {
    const chunkBatch = writeBatch(db);
    for (let i = 0; i < extraChunks.length; i++) {
      chunkBatch.set(doc(db, 'public_playlists', playlistId, 'chunks', `c_${i}`), {
        index: i,
        songs: extraChunks[i],
      });
    }
    await chunkBatch.commit();
  }
}

/** Load any overflow song chunks when opening a huge shared public playlist (>400 songs). */
export async function loadFullPublicPlaylistSongs(pl: { id: string; songs?: Song[]; chunkCount?: number }): Promise<Song[]> {
  const base = Array.isArray(pl.songs) ? pl.songs : [];
  if (!pl.chunkCount || pl.chunkCount <= 0) return base;
  try {
    const snap = await getDocs(collection(db, 'public_playlists', pl.id, 'chunks'));
    const extra = snap.docs
      .map((d) => d.data())
      .sort((a: any, b: any) => (a.index || 0) - (b.index || 0))
      .flatMap((c: any) => (Array.isArray(c.songs) ? c.songs : []));
    return [...base, ...extra];
  } catch {
    return base;
  }
}

/** Deterministic safe public playlist ID scoped to user + playlist name. */
export function publicPlaylistDocId(uid: string, name: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'u';
  return `pub_${safeUid}_${playlistDocId(name)}`.slice(0, 120);
}

/** Delete a public playlist and its overflow chunks (chunks MUST be deleted before parent doc per Firestore rules). */
export async function deletePublicPlaylistWithChunks(playlistId: string): Promise<void> {
  if (!playlistId) return;
  try {
    const chunkSnap = await getDocs(collection(db, 'public_playlists', playlistId, 'chunks'));
    if (chunkSnap.docs.length > 0) {
      const delBatch = writeBatch(db);
      chunkSnap.docs.forEach((d) => delBatch.delete(d.ref));
      await delBatch.commit();
    }
  } catch {}
  await deleteDoc(doc(db, 'public_playlists', playlistId)).catch(() => {});
}

/** Delete a user playlist document and its song chunks immediately (no debounce wait). */
export async function deleteUserPlaylistDocWithChunks(uid: string, name: string): Promise<void> {
  if (!uid || !name.trim()) return;
  const targetId = playlistDocId(name);
  const targetLower = name.trim().toLowerCase();
  const ids = new Set<string>([targetId]);
  try {
    const metaSnap = await getDocs(collection(db, 'users', uid, 'playlists'));
    for (const d of metaSnap.docs) {
      const data = d.data();
      if (String(data?.name || '').trim().toLowerCase() === targetLower) {
        ids.add(d.id);
      }
    }
  } catch {}
  for (const id of ids) {
    try {
      const oldChunks = await getDocs(collection(db, 'users', uid, 'playlists', id, 'chunks'));
      const delBatch = writeBatch(db);
      oldChunks.docs.forEach((c) => delBatch.delete(c.ref));
      delBatch.delete(doc(db, 'users', uid, 'playlists', id));
      await delBatch.commit();
    } catch (err: any) {
      console.warn('Could not delete user playlist doc:', id, err?.message);
    }
  }
}

/** Remove all public copies belonging to a user that match a playlist title (covers legacy timestamp IDs too). */
export async function removeUserPublicCopiesByTitle(userId: string, title: string, knownPublicId?: string): Promise<void> {
  const targetTitle = title.trim().toLowerCase();
  const ids = new Set<string>();
  if (knownPublicId) ids.add(knownPublicId);
  try {
    const snap = await getDocs(query(collection(db, 'public_playlists'), where('userId', '==', userId)));
    for (const d of snap.docs) {
      const data = d.data();
      if (String(data?.title || '').trim().toLowerCase() === targetTitle) {
        ids.add(d.id);
      }
    }
  } catch (err: any) {
    console.warn('Could not query user public playlists for removal:', err?.message);
  }
  await Promise.all(Array.from(ids).map((id) => deletePublicPlaylistWithChunks(id)));
}
