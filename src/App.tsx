import { useState, useEffect, useRef, useCallback, useMemo, FormEvent, ReactNode } from 'react';
import {
  Home, Library, Heart, Search, Play, Pause, SkipBack, SkipForward,
  Shuffle, Repeat, Volume2, VolumeX, Plus, X, AlignLeft, ListMusic,
  Video, Clock, User, LogOut, Upload, Trash2, Globe, ChevronRight,
  Disc3, Music2, Check, PanelLeft, PanelLeftClose, Settings, Sparkles,
  RefreshCw, ArrowUpDown, AlertTriangle, Eye, EyeOff, Loader2,
  BarChart3, Keyboard, Download, Pencil, Save, Undo2, Lock, Users, Camera,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { limit } from 'firebase/firestore';
import {
  auth, db, googleProvider, signInWithPopup, onAuthStateChanged, signOut,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  doc, setDoc, collection, query as queryFirestore, getDocs, onSnapshot,
  Timestamp, handleFirestoreError, OperationType, FirebaseUser,
} from './firebase';
import {
  Song, Album, Playlist, Artist, CuratedPlaylistMeta, ViewSection, RightPanelMode,
  SortOption, AppSettings, TasteProfile, TasteWeightEntry, DEFAULT_SETTINGS, ACCENT_THEMES,
} from './types';
import {
  extractYouTubeVideoId,
  isSongEntry,
  cleanArtistName,
  formatSongDisplay,
  formatTime,
  safeJsonParse,
  isSongDuplicateInList,
  findDuplicatesInList,
  removeDuplicatesKeepFirst,
  sortSongs,
  parseImportEntries,
} from './utils/music';
import { Artwork } from './components/Artwork';
import { TrackRow } from './components/TrackRow';
import { LyricsView } from './components/LyricsView';
import { SongDetailView } from './components/SongDetailView';
import { ImportModal, BackgroundImportState } from './components/ImportModal';
import { NowPlayingSheet } from './components/NowPlayingSheet';
import { BrandLogo } from './components/BrandLogo';
import { TasteOnboardingModal } from './components/TasteOnboardingModal';
import { SettingsModal } from './components/SettingsModal';
import { DuplicateAddWarningModal, DuplicateCleanerModal } from './components/DuplicateModal';
import { ListeningStatsModal } from './components/ListeningStatsModal';
import { KeyboardShortcutsModal } from './components/KeyboardShortcutsModal';
import { PlaylistCover, PlaylistCoverModal } from './components/PlaylistCover';
import { UsersView, CommunityUserPlaylist } from './components/UsersView';
import {
  saveChunkedUserLibrary,
  loadChunkedUserLibrary,
  savePublicPlaylistWithChunks,
  loadFullPublicPlaylistSongs,
  publicPlaylistDocId,
  dedupePlaylistsByName,
  deletePublicPlaylistWithChunks,
  deleteUserPlaylistDocWithChunks,
  removeUserPublicCopiesByTitle,
} from './utils/firestoreLibrary';

declare global {
  interface Window {
    YT: any;
    onYouTubeIframeAPIReady: () => void;
  }
}

const DISCOVERY_CATEGORIES = [
  { id: 'Trending', label: 'Trending' },
  { id: 'Country', label: 'Country' },
  { id: 'Pop', label: 'Pop' },
  { id: 'Hip-Hop', label: 'Hip-Hop' },
  { id: 'Indie', label: 'Indie' },
  { id: 'Rock', label: 'Rock' },
  { id: 'R&B', label: 'R&B' },
  { id: 'Community', label: 'Community' },
];

const SORT_OPTIONS: { id: SortOption; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'title-asc', label: 'Title A–Z' },
  { id: 'title-desc', label: 'Title Z–A' },
  { id: 'artist-asc', label: 'Artist A–Z' },
  { id: 'duration-asc', label: 'Shortest' },
  { id: 'duration-desc', label: 'Longest' },
];

export default function App() {
  // --- Playback & Library State ---
  const [playlist, setPlaylist] = useState<Song[]>(() =>
    safeJsonParse<Song[]>('unlimitedPlaylist', []).filter(isSongEntry)
  );
  const [currentSong, setCurrentSong] = useState<Song | null>(() => {
    const saved = safeJsonParse<Song | null>('currentSong', null);
    return isSongEntry(saved) ? saved : null;
  });
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [volume, setVolume] = useState(80);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [sleepTimer, setSleepTimer] = useState<number | null>(null);

  const [likedSongs, setLikedSongs] = useState<Song[]>(() =>
    safeJsonParse<Song[]>('likedSongs', [])
  );
  const [playlists, setPlaylists] = useState<Playlist[]>(() =>
    dedupePlaylistsByName(safeJsonParse<Playlist[]>('userPlaylists', []))
  );
  const [favoriteArtists, setFavoriteArtists] = useState<Artist[]>(() =>
    safeJsonParse<Artist[]>('favoriteArtists', [])
  );
  const [recentlyPlayed, setRecentlyPlayed] = useState<Song[]>(() =>
    safeJsonParse<Song[]>('recentlyPlayed', []).filter(isSongEntry)
  );
  const [playStats, setPlayStats] = useState<Record<string, { count: number; lastPlayed: number }>>(() =>
    safeJsonParse('playStats', {})
  );
  const [tasteWeights, setTasteWeights] = useState<Record<string, TasteWeightEntry>>(() =>
    safeJsonParse('tuneTrailTasteWeights', {})
  );
  const engagedSongIdRef = useRef<string | null>(null);
  const playStartTimeRef = useRef<number>(0);

  // --- Settings & Taste Profile ---
  const [settings, setSettings] = useState<AppSettings>(() => ({
    ...DEFAULT_SETTINGS,
    ...safeJsonParse<Partial<AppSettings>>('tuneTrailSettings', {}),
  }));
  const [tasteProfile, setTasteProfile] = useState<TasteProfile>(() =>
    safeJsonParse<TasteProfile>('tuneTrailTaste', { completed: false, artists: [], genres: [] })
  );

  // --- Navigation & UI State ---
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 1024);
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    const saved = safeJsonParse<Partial<AppSettings>>('tuneTrailSettings', {});
    return Boolean(saved.sidebarOpenOnStart);
  });
  const [viewingSection, setViewingSection] = useState<ViewSection>('home');
  const [selectedPublicMeta, setSelectedPublicMeta] = useState<{ id: string; userId?: string; title?: string } | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{ songs: Song[]; artists: Song[]; albums: Album[]; playlists: any[] }>({
    songs: [],
    artists: [],
    albums: [],
    playlists: [],
  });
  const [activeSearchTab, setActiveSearchTab] = useState<'songs' | 'artists' | 'albums' | 'playlists'>('songs');
  const [isSearching, setIsSearching] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const [discoveryCategory, setDiscoveryCategory] = useState('Trending');
  const [discoverySongs, setDiscoverySongs] = useState<Song[]>([]);
  const [recommendations, setRecommendations] = useState<Song[]>([]);
  const [isRecsLoading, setIsRecsLoading] = useState(false);
  const [recsRefreshTick, setRecsRefreshTick] = useState(0);
  const [isDiscoveryLoading, setIsDiscoveryLoading] = useState(false);
  const [featuredSong, setFeaturedSong] = useState<Song | null>(null);
  const [communityPlaylists, setCommunityPlaylists] = useState<any[]>([]);
  const [communityFilter, setCommunityFilter] = useState('');
  const [curatedPlaylists, setCuratedPlaylists] = useState<CuratedPlaylistMeta[]>([]);
  const [loadingCuratedSlug, setLoadingCuratedSlug] = useState<string | null>(null);
  const [isCoverModalOpen, setIsCoverModalOpen] = useState(false);

  const [selectedArtist, setSelectedArtist] = useState<string | null>(null);
  const [selectedSong, setSelectedSong] = useState<Song | null>(null);
  const lastNonSongSectionRef = useRef<Exclude<ViewSection, 'song'>>('home');
  const [artistAvatar, setArtistAvatar] = useState<string>('');
  const [artistSongs, setArtistSongs] = useState<Song[]>([]);
  const [artistAlbums, setArtistAlbums] = useState<Album[]>([]);
  const [isArtistLoading, setIsArtistLoading] = useState(false);
  const [selectedPlaylist, setSelectedPlaylist] = useState<Playlist | null>(null);
  const [playlistRecs, setPlaylistRecs] = useState<Song[]>([]);
  const [isPlaylistRecsLoading, setIsPlaylistRecsLoading] = useState(false);

  const [sortOrder, setSortOrder] = useState<SortOption>(() => {
    const saved = safeJsonParse<Partial<AppSettings>>('tuneTrailSettings', {});
    return saved.defaultSort || 'default';
  });
  const [listFilter, setListFilter] = useState('');

  const [rightPanel, setRightPanel] = useState<RightPanelMode>(null);
  const [isLyricsExpanded, setIsLyricsExpanded] = useState(false);
  const [isVideoExpanded, setIsVideoExpanded] = useState(false);
  const [nowPlayingSheetTab, setNowPlayingSheetTab] = useState<'player' | 'lyrics' | 'queue' | null>(null);

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importJob, setImportJob] = useState<BackgroundImportState>({
    status: 'idle',
    tab: 'text',
    playlistName: '',
    artistFilter: '',
    textValue: '',
    youtubeUrl: '',
    spotifyUrl: '',
    current: 0,
    total: 0,
    currentLabel: '',
    preview: null,
  });
  const importCancelRef = useRef(false);
  const importRunIdRef = useRef(0);
  const importPartialResultsRef = useRef<{ originalQuery: string; song: Song | null; confidence?: number; alternatives?: Song[]; expectedArtist?: string }[]>([]);
  const [playlistVisibleCount, setPlaylistVisibleCount] = useState(120);
  const [likedVisibleCount, setLikedVisibleCount] = useState(120);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isTasteModalOpen, setIsTasteModalOpen] = useState(false);
  const [isTasteEditing, setIsTasteEditing] = useState(false);
  const [isCreatePlaylistOpen, setIsCreatePlaylistOpen] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [songToAddToPlaylist, setSongToAddToPlaylist] = useState<Song | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<{ song: Song; playlistName: string } | null>(null);
  const [duplicateCleanerTarget, setDuplicateCleanerTarget] = useState<'liked' | 'playlist' | null>(null);
  const [isSleepTimerOpen, setIsSleepTimerOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isStatsOpen, setIsStatsOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isRenameOpen, setIsRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [playbackRate, setPlaybackRate] = useState(1);
  const [toast, setToast] = useState<{
    message: string;
    type: 'success' | 'error' | 'info';
    undoAction?: () => void;
  } | null>(null);

  // --- Auth & Spotify State ---
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [hasLoadedFromFirestore, setHasLoadedFromFirestore] = useState(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [isAuthLoading, setIsAuthLoading] = useState(false);

  const [isSpotifyAuthenticated, setIsSpotifyAuthenticated] = useState(false);
  const [isSpotifyConfigured, setIsSpotifyConfigured] = useState(true);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<any[]>([]);
  const [spotifyTracks, setSpotifyTracks] = useState<any[]>([]);
  const [selectedSpotifyPlaylist, setSelectedSpotifyPlaylist] = useState<any>(null);
  const [isSpotifyPlaylistsLoading, setIsSpotifyPlaylistsLoading] = useState(false);
  const [isSpotifyTracksLoading, setIsSpotifyTracksLoading] = useState(false);
  const [spotifyError, setSpotifyError] = useState('');

  // --- Refs ---
  const playerRef = useRef<any>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const progressInterval = useRef<any>(null);
  const stuckTimerRef = useRef<any>(null);
  const localUpdateTimestamp = useRef<number>(0);
  const isRetryingRef = useRef(false);
  const failedSongIdsRef = useRef<Set<string>>(new Set());
  const lastLoadedVideoIdRef = useRef<string | null>(null);
  const pendingSongRef = useRef<Song | null>(null);
  const toastTimerRef = useRef<any>(null);

  const playlistRef = useRef(playlist);
  const currentSongRef = useRef(currentSong);
  const currentIndexRef = useRef(currentIndex);
  const isPlayingRef = useRef(isPlaying);
  const likedSongsRef = useRef(likedSongs);
  const userPlaylistsRef = useRef(playlists);
  const favoriteArtistsRef = useRef(favoriteArtists);
  const discoverySongsRef = useRef(discoverySongs);
  const isRepeatRef = useRef(isRepeat);
  const isShuffleRef = useRef(isShuffle);
  const isMutedRef = useRef(isMuted);
  const volumeRef = useRef(volume);

  const nextSongRef = useRef<() => void>(() => {});
  const handleSongRetryRef = useRef<(song: Song | null) => void>(() => {});

  useEffect(() => { playlistRef.current = playlist; }, [playlist]);
  useEffect(() => { currentSongRef.current = currentSong; }, [currentSong]);
  useEffect(() => { currentIndexRef.current = currentIndex; }, [currentIndex]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { likedSongsRef.current = likedSongs; }, [likedSongs]);
  useEffect(() => { userPlaylistsRef.current = playlists; }, [playlists]);
  useEffect(() => { favoriteArtistsRef.current = favoriteArtists; }, [favoriteArtists]);
  useEffect(() => { discoverySongsRef.current = discoverySongs; }, [discoverySongs]);
  useEffect(() => { isRepeatRef.current = isRepeat; }, [isRepeat]);
  useEffect(() => { isShuffleRef.current = isShuffle; }, [isShuffle]);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  useEffect(() => { volumeRef.current = volume; }, [volume]);
  useEffect(() => { isRetryingRef.current = isRetrying; }, [isRetrying]);

  const showToast = useCallback(
    (message: string, type: 'success' | 'error' | 'info' = 'info', undoAction?: () => void) => {
      setToast({ message, type, undoAction });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), undoAction ? 4500 : 2800);
    },
    []
  );

  const clearStuckTimer = () => {
    if (stuckTimerRef.current) {
      clearTimeout(stuckTimerRef.current);
      stuckTimerRef.current = null;
    }
  };

  const stopProgressTimer = () => {
    if (progressInterval.current) {
      clearInterval(progressInterval.current);
      progressInterval.current = null;
    }
  };

  const startProgressTimer = () => {
    stopProgressTimer();
    progressInterval.current = setInterval(() => {
      try {
        if (playerRef.current?.getCurrentTime) {
          const t = Number(playerRef.current.getCurrentTime());
          if (Number.isFinite(t) && t >= 0) {
            setCurrentTime(t);
            // Automatically learn stronger taste signal once the user listens past 45s
            if (
              t >= 45 &&
              currentSongRef.current &&
              engagedSongIdRef.current !== currentSongRef.current.id
            ) {
              engagedSongIdRef.current = currentSongRef.current.id;
              recordTasteSignalRef.current(currentSongRef.current, 'engaged');
            }
          }
        }
        if (playerRef.current?.getDuration) {
          const d = Number(playerRef.current.getDuration());
          if (Number.isFinite(d) && d > 0) {
            setDuration((prev) => (Math.abs(prev - d) > 0.5 ? d : prev));
          }
        }
      } catch {}
    }, 500);
  };

  const safeFetch = useCallback(async (url: string, options?: RequestInit) => {
    const response = await fetch(url, options);
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      throw new Error('Server is restarting. Please try again in a moment.');
    }
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error?.message || data.error || `Request failed (${response.status})`);
    }
    return data;
  }, []);

  // --- Responsive listener ---
  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // --- Sleep timer ---
  useEffect(() => {
    if (sleepTimer === null) return;
    const id = setInterval(() => {
      setSleepTimer((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          playerRef.current?.pauseVideo?.();
          setIsPlaying(false);
          showToast('Sleep timer finished', 'info');
          return null;
        }
        return prev - 1;
      });
    }, 60000);
    return () => clearInterval(id);
  }, [sleepTimer, showToast]);

  // --- LocalStorage persistence (quota-safe for 2,000+ song playlists!) & dynamic accent theme ---
  useEffect(() => {
    try { localStorage.setItem('unlimitedPlaylist', JSON.stringify(playlist)); } catch {}
  }, [playlist]);
  useEffect(() => {
    try { localStorage.setItem('likedSongs', JSON.stringify(likedSongs)); } catch {}
  }, [likedSongs]);
  useEffect(() => {
    try { localStorage.setItem('favoriteArtists', JSON.stringify(favoriteArtists)); } catch {}
  }, [favoriteArtists]);
  useEffect(() => {
    try {
      localStorage.setItem('userPlaylists', JSON.stringify(playlists));
    } catch {
      // Very large playlists (2,000+ songs) exceed browser ~5MB localStorage — Firestore chunked storage keeps them safe!
    }
  }, [playlists]);
  useEffect(() => {
    try { localStorage.setItem('tuneTrailSettings', JSON.stringify(settings)); } catch {}
  }, [settings]);
  useEffect(() => {
    try { localStorage.setItem('tuneTrailTaste', JSON.stringify(tasteProfile)); } catch {}
  }, [tasteProfile]);

  useEffect(() => {
    const theme = ACCENT_THEMES.find((t) => t.id === settings.accent) || ACCENT_THEMES[0];
    document.documentElement.style.setProperty('--color-accent', theme.color);
    document.documentElement.style.setProperty('--color-accent-hover', theme.hover);
  }, [settings.accent]);

  // Show first-time taste picker (3+ favorite artists & genres) after auth check finishes
  useEffect(() => {
    if (isAuthReady && !tasteProfile.completed) {
      setIsTasteEditing(false);
      setIsTasteModalOpen(true);
    }
  }, [isAuthReady, tasteProfile.completed]);

  // --- Firebase Auth & Firestore Sync ---
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setIsAuthReady(true);
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user) {
      setHasLoadedFromFirestore(false);
      return;
    }

    const userDocRef = doc(db, 'users', user.uid);
    const unsub = onSnapshot(
      userDocRef,
      (docSnap) => {
        const elapsed = Date.now() - localUpdateTimestamp.current;
        if (docSnap.metadata.hasPendingWrites || elapsed < 3000) return;

        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.favoriteArtists && JSON.stringify(data.favoriteArtists) !== JSON.stringify(favoriteArtistsRef.current)) {
            setFavoriteArtists(data.favoriteArtists);
          }
          if (data.tasteProfile && data.tasteProfile.completed) {
            setTasteProfile(data.tasteProfile);
          }
          if (data.username && !settings.displayName) {
            setSettings((prev) => ({ ...prev, displayName: data.username }));
          }
          // Load chunked subcollections (handles 2,000–20,000+ songs) with seamless legacy inline fallback
          loadChunkedUserLibrary(user.uid, data)
            .then(({ playlists: cloudPlaylists, likedSongs: cloudLiked }) => {
              if (Date.now() - localUpdateTimestamp.current < 3000) return;
              if (cloudLiked.length > 0 || (Array.isArray(data.likedSongs) && data.likedSongs.length === 0)) {
                if (cloudLiked.length !== likedSongsRef.current.length || JSON.stringify(cloudLiked.slice(0, 5)) !== JSON.stringify(likedSongsRef.current.slice(0, 5))) {
                  setLikedSongs(cloudLiked);
                }
              }
              if (cloudPlaylists.length > 0 || (data.playlistStorage === 'chunked' && cloudPlaylists.length === 0)) {
                const uniqueCloud = dedupePlaylistsByName(cloudPlaylists);
                const cloudSig = uniqueCloud.map((p) => `${p.name}:${p.songs.length}:${p.isPublic ? 1 : 0}`).join('|');
                const localSig = userPlaylistsRef.current.map((p) => `${p.name}:${p.songs.length}:${p.isPublic ? 1 : 0}`).join('|');
                if (cloudSig !== localSig) {
                  setPlaylists(uniqueCloud);
                }
              }
            })
            .catch((err) => console.warn('Chunked library load warning:', err?.message))
            .finally(() => setHasLoadedFromFirestore(true));
          return;
        } else {
          setDoc(userDocRef, {
            uid: user.uid,
            username: settings.displayName || user.displayName || user.email?.split('@')[0] || 'Listener',
            likedSongs: [],
            likedChunkCount: 0,
            playlists: [],
            playlistStorage: 'chunked',
            favoriteArtists: favoriteArtistsRef.current,
            tasteProfile,
            updatedAt: Timestamp.now(),
          }).catch((err) => handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`));
        }
        setHasLoadedFromFirestore(true);
      },
      (err) => {
        console.warn('Firestore user sync warning:', err?.message);
        setHasLoadedFromFirestore(true);
      }
    );
    return () => unsub();
  }, [user]);

  useEffect(() => {
    const unsub = onSnapshot(
      queryFirestore(collection(db, 'public_playlists'), limit(100)),
      (snapshot) => {
        setCommunityPlaylists(snapshot.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => {
        console.warn('Firestore community playlists warning:', err?.message);
      }
    );
    return () => unsub();
  }, []);

  const refreshCommunityPlaylists = useCallback(async () => {
    try {
      const snap = await getDocs(queryFirestore(collection(db, 'public_playlists'), limit(100)));
      setCommunityPlaylists(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      showToast('Refreshed community users', 'info');
    } catch {
      showToast('Could not refresh community playlists', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    let active = true;
    safeFetch('/api/curated-playlists')
      .then((d) => {
        if (active && Array.isArray(d?.items)) {
          setCuratedPlaylists(d.items);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, [safeFetch]);

  useEffect(() => {
    if (!user || !hasLoadedFromFirestore) return;
    const timer = setTimeout(() => {
      const displayName = settings.displayName || user.displayName || user.email?.split('@')[0] || 'Listener';
      saveChunkedUserLibrary(user.uid, displayName, likedSongs, playlists, favoriteArtists, tasteProfile)
        .catch((err) => console.warn('Firestore chunked save warning:', err?.message));
    }, 1400);
    return () => clearTimeout(timer);
  }, [user, hasLoadedFromFirestore, likedSongs, playlists, favoriteArtists, tasteProfile, settings.displayName]);

  // --- YouTube Player Initialization (with Error 2 safeguards & nocookie host) ---
  const initPlayer = useCallback(() => {
    if (playerRef.current || !window.YT?.Player) return;
    const hostEl = playerHostRef.current;
    if (!hostEl) return;

    // Create the YouTube mount element outside React's virtual DOM so when the
    // IFrame API replaces it with an <iframe>, React never throws insertBefore errors.
    hostEl.innerHTML = '';
    const mountEl = document.createElement('div');
    mountEl.id = 'player';
    mountEl.style.width = '100%';
    mountEl.style.height = '100%';
    hostEl.appendChild(mountEl);

    const initialSong = pendingSongRef.current || currentSongRef.current || playlistRef.current[currentIndexRef.current];
    const initialVideoId = extractYouTubeVideoId(initialSong?.id);
    const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : undefined;
    lastLoadedVideoIdRef.current = initialVideoId;

    try {
      playerRef.current = new window.YT.Player(mountEl, {
        height: '100%',
        width: '100%',
        host: 'https://www.youtube-nocookie.com',
        ...(initialVideoId ? { videoId: initialVideoId } : {}),
        playerVars: {
          autoplay: 0,
          rel: 0,
          controls: 1,
          enablejsapi: 1,
          playsinline: 1,
          ...(origin ? { origin } : {}),
        },
        events: {
          onReady: () => {
            setIsPlayerReady(true);
            try {
              playerRef.current?.setVolume(volumeRef.current);
              if (isMutedRef.current) playerRef.current?.mute();
              else playerRef.current?.unMute();
            } catch {}

            const songToPlay = pendingSongRef.current || currentSongRef.current || playlistRef.current[currentIndexRef.current];
            const validId = extractYouTubeVideoId(songToPlay?.id);
            if (validId && playerRef.current) {
              try {
                const loadedId = playerRef.current.getVideoData?.()?.video_id;
                if (isPlayingRef.current) {
                  if (loadedId !== validId && lastLoadedVideoIdRef.current !== validId) {
                    lastLoadedVideoIdRef.current = validId;
                    playerRef.current.loadVideoById(validId);
                  }
                  playerRef.current.playVideo();
                  pendingSongRef.current = null;
                } else if (loadedId !== validId && lastLoadedVideoIdRef.current !== validId) {
                  lastLoadedVideoIdRef.current = validId;
                  playerRef.current.cueVideoById(validId);
                }
              } catch {}
            }
          },
          onStateChange: (e: any) => {
            if (e.data === window.YT.PlayerState.ENDED) {
              if (currentSongRef.current) {
                recordTasteSignalRef.current(currentSongRef.current, 'complete');
              }
              clearStuckTimer();
              nextSongRef.current();
            } else if (e.data === window.YT.PlayerState.PLAYING) {
              setIsPlaying(true);
              try {
                const d = Number(playerRef.current.getDuration());
                setDuration(Number.isFinite(d) && d > 0 ? d : 0);
              } catch {}
              startProgressTimer();
              clearStuckTimer();
            } else if (e.data === window.YT.PlayerState.PAUSED) {
              setIsPlaying(false);
              stopProgressTimer();
              clearStuckTimer();
            } else if (e.data === -1 || e.data === 3 || e.data === 5) {
              if (isPlayingRef.current && currentSongRef.current && !isRetryingRef.current && !stuckTimerRef.current) {
                stuckTimerRef.current = setTimeout(() => {
                  stuckTimerRef.current = null;
                  if (!isPlayingRef.current || !currentSongRef.current || isRetryingRef.current) return;
                  handleSongRetryRef.current(currentSongRef.current);
                }, 6500);
              }
            }
          },
          onError: (e: any) => {
            clearStuckTimer();
            const activeSong = currentSongRef.current;
            const errorCode = e?.data;
            if (errorCode === 2 && !activeSong) return;

            if ([2, 100, 101, 150].includes(errorCode)) {
              if (activeSong?.id) failedSongIdsRef.current.add(activeSong.id);
              if (activeSong) handleSongRetryRef.current(activeSong);
            }
          },
        },
      });
    } catch (err) {
      console.warn('YT player init failed:', err);
    }
  }, []);

  useEffect(() => {
    if (!isAuthReady) return;
    if (window.YT?.Player) {
      initPlayer();
    } else {
      window.onYouTubeIframeAPIReady = initPlayer;
      if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
    }
  }, [initPlayer, isAuthReady]);

  useEffect(() => {
    return () => {
      stopProgressTimer();
      clearStuckTimer();
    };
  }, []);

  // Backup ended poller
  useEffect(() => {
    const id = setInterval(() => {
      if (isPlayerReady && playerRef.current && isPlaying) {
        try {
          if (playerRef.current.getPlayerState?.() === 0) {
            nextSongRef.current();
          }
        } catch {}
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isPlayerReady, isPlaying]);

  useEffect(() => {
    if (isPlayerReady && playerRef.current) {
      try { playerRef.current.setVolume(volume); } catch {}
    }
  }, [volume, isPlayerReady]);

  useEffect(() => {
    if (isPlayerReady && playerRef.current) {
      try {
        if (isMuted) playerRef.current.mute();
        else playerRef.current.unMute();
      } catch {}
    }
  }, [isMuted, isPlayerReady]);

  // --- Spotify Config & Auth ---
  useEffect(() => {
    let active = true;
    safeFetch('/api/config')
      .then((d) => {
        if (!active) return;
        setIsSpotifyConfigured(d.spotifyClientId === 'Set' && d.spotifyClientSecret === 'Set');
        if (d.spotifyAuthenticated) {
          setIsSpotifyAuthenticated(true);
          safeFetch('/api/spotify/playlists')
            .then((pl) => {
              if (active) {
                setSpotifyError('');
                setSpotifyPlaylists(pl.items || []);
              }
            })
            .catch((err: any) => {
              if (active) {
                setIsSpotifyAuthenticated(false);
                setSpotifyPlaylists([]);
                setSpotifyError(err?.message || '');
              }
            });
        }
      })
      .catch(() => {
        if (active) setIsSpotifyConfigured(false);
      });

    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'SPOTIFY_AUTH_SUCCESS') {
        setSpotifyError('');
        setIsSpotifyAuthenticated(true);
        setIsSpotifyPlaylistsLoading(true);
        safeFetch('/api/spotify/playlists')
          .then((d) => {
            setSpotifyPlaylists(d.items || []);
            setSpotifyError('');
          })
          .catch((err: any) => {
            const msg = err?.message || 'Could not load Spotify playlists.';
            setIsSpotifyAuthenticated(false);
            setSpotifyPlaylists([]);
            setSpotifyError(msg);
            showToast(msg, 'error');
          })
          .finally(() => setIsSpotifyPlaylistsLoading(false));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [safeFetch, showToast]);

  // --- Retry / Swap Unavailable Track ---
  const handleSongRetry = useCallback(async (song: Song | null) => {
    if (!song || isRetryingRef.current) return;
    clearStuckTimer();
    isRetryingRef.current = true;
    setIsRetrying(true);

    const { title, artist } = formatSongDisplay(song);
    showToast(`Finding working version of "${title}"`, 'info');

    try {
      if (song.id) failedSongIdsRef.current.add(song.id);
      const queries = [
        `${artist} ${title} topic`.trim(),
        `${artist} ${title} official audio`.trim(),
        `${title} ${artist} lyrics`.trim(),
      ];

      for (const q of queries) {
        if (!q) continue;
        const data = await safeFetch(`/api/search?q=${encodeURIComponent(q)}`);
        const alt = (data.items || [])
          .filter((item: any) => item.type === 'video' && isSongEntry(item))
          .find((item: Song) => !failedSongIdsRef.current.has(item.id));

        if (alt) {
          failedSongIdsRef.current.add(alt.id);
          currentSongRef.current = alt;
          localStorage.setItem('currentSong', JSON.stringify(alt));
          setCurrentSong(alt);
          setPlaylist((prev) => prev.map((s) => (s.id === song.id ? alt : s)));
          setLikedSongs((prev) => prev.map((s) => (s.id === song.id ? alt : s)));

          setTimeout(() => {
            try {
              if (playerRef.current?.loadVideoById) {
                lastLoadedVideoIdRef.current = alt.id;
                playerRef.current.loadVideoById(alt.id);
                playerRef.current.playVideo();
              }
            } catch {}
            setIsRetrying(false);
            isRetryingRef.current = false;
          }, 250);
          return;
        }
      }

      showToast(`Couldn't play "${title}". Try another search result.`, 'error');
    } catch {
      showToast(`Couldn't load "${title}"`, 'error');
    } finally {
      setIsRetrying(false);
      isRetryingRef.current = false;
    }
  }, [safeFetch, showToast]);

  useEffect(() => { handleSongRetryRef.current = handleSongRetry; }, [handleSongRetry]);

  // --- Discovery & Recommendations (Strictly Songs Only) ---
  const fetchDiscoverySongs = useCallback(async (category: string) => {
    if (category === 'Community') return;
    setIsDiscoveryLoading(true);
    try {
      const data = await safeFetch(`/api/discover?category=${encodeURIComponent(category)}`);
      const songs = (data.items || []).filter((i: any) => i.type === 'video' && isSongEntry(i)).slice(0, 12);
      setDiscoverySongs(songs);
      if (songs.length > 0) setFeaturedSong(songs[0]);
    } catch (err) {
      console.warn('Discovery fetch error:', err);
    } finally {
      setIsDiscoveryLoading(false);
    }
  }, [safeFetch]);

  useEffect(() => {
    fetchDiscoverySongs(discoveryCategory);
  }, [discoveryCategory, fetchDiscoverySongs]);

  const recordTasteSignal = useCallback(
    (song: Song, type: 'play' | 'engaged' | 'complete' | 'like' | 'unlike' | 'skip') => {
      if (!song) return;
      const artist = cleanArtistName(formatSongDisplay(song).artist);
      if (
        !artist ||
        artist === 'Unknown artist' ||
        /mashup|megamix|andywu|compilation|playlist|vevo/i.test(artist)
      ) {
        return;
      }
      const key = artist.toLowerCase();
      const deltas: Record<typeof type, number> = {
        play: 1.0,
        engaged: 2.0,
        complete: 2.5,
        like: 4.0,
        unlike: -3.0,
        skip: -0.5,
      };
      setTasteWeights((prev) => {
        const existing: TasteWeightEntry = prev[key] || {
          artist,
          score: 0,
          plays: 0,
          likes: 0,
          skips: 0,
          completions: 0,
          lastUpdated: Date.now(),
        };
        const nextEntry: TasteWeightEntry = {
          artist: existing.artist || artist,
          score: Math.max(0, Number((existing.score + deltas[type]).toFixed(2))),
          plays: existing.plays + (type === 'play' ? 1 : 0),
          likes: Math.max(0, existing.likes + (type === 'like' ? 1 : type === 'unlike' ? -1 : 0)),
          skips: existing.skips + (type === 'skip' ? 1 : 0),
          completions: existing.completions + (type === 'complete' ? 1 : 0),
          lastUpdated: Date.now(),
        };
        const next = { ...prev, [key]: nextEntry };
        try {
          localStorage.setItem('tuneTrailTasteWeights', JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    []
  );

  const recordTasteSignalRef = useRef(recordTasteSignal);
  useEffect(() => {
    recordTasteSignalRef.current = recordTasteSignal;
  }, [recordTasteSignal]);

  // Rank learned artists with exponential recency decay (half-life ~21 days)
  const topLearnedArtists = useMemo<TasteWeightEntry[]>(() => {
    const now = Date.now();
    const dayMs = 86_400_000;
    return Object.values(tasteWeights)
      .filter((e) => e.score > 0.25)
      .map((e) => {
        const ageDays = Math.max(0, (now - e.lastUpdated) / dayMs);
        const decayed = e.score * Math.exp(-ageDays / 21);
        return { ...e, decayed };
      })
      .sort((a, b) => b.decayed - a.decayed)
      .slice(0, 12)
      .map(({ decayed: _d, ...rest }) => rest);
  }, [tasteWeights]);

  const learnedArtistKey = topLearnedArtists
    .slice(0, 5)
    .map((a) => a.artist)
    .join('|');

  useEffect(() => {
    let cancelled = false;
    const loadRecs = async () => {
      const validRecent = recentlyPlayed.filter(isSongEntry);
      const validLiked = likedSongs.filter(isSongEntry);

      // Blend learned listening weights + explicit taste profile + followed artists + likes/recent plays
      const seedArtists: string[] = [];
      const pushArtist = (name: string) => {
        const cleaned = cleanArtistName(name);
        if (
          cleaned &&
          cleaned !== 'Unknown artist' &&
          !/mashup|megamix|andywu|compilation|playlist|vevo/i.test(cleaned) &&
          !seedArtists.some((a) => a.toLowerCase() === cleaned.toLowerCase())
        ) {
          seedArtists.push(cleaned);
        }
      };

      for (const l of topLearnedArtists.slice(0, 4)) pushArtist(l.artist);
      for (const a of tasteProfile.artists) pushArtist(a.name);
      for (const a of favoriteArtists) pushArtist(a.name);
      for (const s of [...validLiked, ...validRecent]) pushArtist(formatSongDisplay(s).artist);

      const excludeIds = [...validRecent.slice(0, 6), ...validLiked.slice(0, 6)].map((s) => s.id).join(',');

      // Serve cached recs instantly when available (unless user clicked Refresh)
      const cacheKey = `recsCache:${seedArtists.slice(0, 6).join(',')}:${(tasteProfile.genres || []).join(',')}`;
      if (recsRefreshTick === 0) {
        try {
          const raw = sessionStorage.getItem(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && parsed.length >= 6) {
              setRecommendations(parsed.filter(isSongEntry));
              setIsRecsLoading(false);
              return;
            }
          }
        } catch {}
      }

      setIsRecsLoading(true);
      try {
        const params = new URLSearchParams({
          artists: seedArtists.slice(0, 6).join(','),
          genres: (tasteProfile.genres || []).slice(0, 4).join(','),
          excludeIds,
          limit: '10',
        });
        const data = await safeFetch(`/api/recommendations?${params.toString()}`);
        const items = (data.items || []).filter(isSongEntry);
        if (!cancelled && items.length > 0) {
          setRecommendations(items);
          try {
            sessionStorage.setItem(cacheKey, JSON.stringify(items));
          } catch {}
          setIsRecsLoading(false);
          return;
        }
      } catch {}

      if (!cancelled) {
        setRecommendations(discoverySongs.slice(1, 9).length > 0 ? discoverySongs.slice(1, 9) : discoverySongs.slice(0, 8));
        setIsRecsLoading(false);
      }
    };
    loadRecs();
    return () => { cancelled = true; };
  }, [tasteProfile, learnedArtistKey, favoriteArtists.length, likedSongs.length, recentlyPlayed.length, recsRefreshTick, safeFetch]);

  // Fetch bottom-of-playlist song suggestions when viewing an owned playlist
  const loadPlaylistRecommendations = useCallback(async (pl: Playlist | null) => {
    if (!pl) {
      setPlaylistRecs([]);
      return;
    }
    setIsPlaylistRecsLoading(true);
    try {
      const seedArtists: string[] = [];
      for (const s of pl.songs.slice(0, 12)) {
        const a = formatSongDisplay(s).artist;
        if (a && !seedArtists.includes(a)) seedArtists.push(a);
      }
      if (seedArtists.length === 0) {
        for (const a of tasteProfile.artists) seedArtists.push(a.name);
      }
      const excludeIds = pl.songs.map((s) => s.id).join(',');
      const params = new URLSearchParams({
        artists: seedArtists.slice(0, 5).join(','),
        genres: (tasteProfile.genres || []).slice(0, 3).join(','),
        excludeIds,
        limit: '8',
      });
      const data = await safeFetch(`/api/recommendations?${params.toString()}`);
      setPlaylistRecs((data.items || []).filter(isSongEntry));
    } catch {
      setPlaylistRecs([]);
    } finally {
      setIsPlaylistRecsLoading(false);
    }
  }, [safeFetch, tasteProfile.artists, tasteProfile.genres]);

  useEffect(() => {
    if (viewingSection === 'playlist' && selectedPlaylist && playlists.some((p) => p.name === selectedPlaylist.name)) {
      loadPlaylistRecommendations(selectedPlaylist);
    }
  }, [viewingSection, selectedPlaylist?.name]);

  // --- Search Suggestions ---
  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(() => {
      fetch(`/api/suggestions?q=${encodeURIComponent(searchQuery.trim())}`)
        .then((r) => r.json())
        .then((d) => setSuggestions(Array.isArray(d) ? d.slice(0, 6) : []))
        .catch(() => setSuggestions([]));
    }, 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // --- Playback Controls ---
  const trackPlay = (song: Song) => {
    if (!isSongEntry(song)) return;
    engagedSongIdRef.current = null;
    playStartTimeRef.current = Date.now();
    recordTasteSignal(song, 'play');
    setRecentlyPlayed((prev) => {
      const next = [song, ...prev.filter((s) => s.id !== song.id && isSongEntry(s))].slice(0, 24);
      localStorage.setItem('recentlyPlayed', JSON.stringify(next));
      return next;
    });
    const artist = cleanArtistName(song.uploaderName);
    setPlayStats((prev) => {
      const next = {
        ...prev,
        [artist]: { count: (prev[artist]?.count || 0) + 1, lastPlayed: Date.now() },
      };
      localStorage.setItem('playStats', JSON.stringify(next));
      return next;
    });
  };

  const playSong = useCallback((song: Song, context?: Song[]) => {
    clearStuckTimer();
    const validId = extractYouTubeVideoId(song?.id);
    if (!validId) {
      handleSongRetry(song);
      return;
    }

    const normalized = song.id === validId ? song : { ...song, id: validId };
    trackPlay(normalized);
    currentSongRef.current = normalized;
    setCurrentSong(normalized);
    localStorage.setItem('currentSong', JSON.stringify(normalized));

    if (Array.isArray(context) && context.length > 0) {
      setPlaylist(context);
      const idx = context.findIndex((s) => s.id === normalized.id);
      setCurrentIndex(idx >= 0 ? idx : 0);
    } else {
      const curList = playlistRef.current;
      const idx = curList.findIndex((s) => s.id === normalized.id);
      if (idx >= 0) {
        setCurrentIndex(idx);
      } else {
        const nextList = [...curList];
        const insertAt = curList.length > 0 ? Math.min(currentIndexRef.current + 1, curList.length) : 0;
        nextList.splice(insertAt, 0, normalized);
        setPlaylist(nextList);
        setCurrentIndex(insertAt);
      }
    }

    setIsPlaying(true);
    setCurrentTime(0);
    if (settings.autoOpenLyrics) {
      setSelectedSong(normalized);
      setViewingSection('song');
    }

    if (playerRef.current && isPlayerReady) {
      try {
        lastLoadedVideoIdRef.current = validId;
        playerRef.current.loadVideoById(validId);
        playerRef.current.playVideo();
      } catch (e) {
        console.warn('Direct play error:', e);
      }
    } else {
      pendingSongRef.current = normalized;
      if (!playerRef.current) initPlayer();
    }
  }, [handleSongRetry, initPlayer, isPlayerReady, isMobile, settings.autoOpenLyrics]);

  const togglePlay = () => {
    if (!currentSong) {
      if (discoverySongs[0]) playSong(discoverySongs[0], discoverySongs);
      return;
    }
    if (!playerRef.current || !isPlayerReady) {
      pendingSongRef.current = currentSong;
      setIsPlaying(true);
      initPlayer();
      return;
    }
    try {
      const state = playerRef.current.getPlayerState?.();
      if (state === window.YT.PlayerState.PLAYING || state === window.YT.PlayerState.BUFFERING) {
        playerRef.current.pauseVideo();
        setIsPlaying(false);
      } else {
        playerRef.current.unMute?.();
        playerRef.current.playVideo();
        setIsPlaying(true);
      }
    } catch {}
  };

  const seekTo = (seconds: number) => {
    const safeSec = Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
    setCurrentTime(safeSec);
    try {
      playerRef.current?.seekTo?.(safeSec, true);
    } catch {}
  };

  const updateImportJob = useCallback((patch: Partial<BackgroundImportState>) => {
    setImportJob((prev) => ({ ...prev, ...patch }));
  }, []);

  const cancelImportJob = useCallback(() => {
    importCancelRef.current = true;
    importRunIdRef.current += 1;
    setImportJob((prev) => ({
      ...prev,
      status: 'idle',
      current: 0,
      total: 0,
      currentLabel: '',
    }));
    showToast('Import canceled', 'info');
  }, [showToast]);

  const savePartialImport = useCallback(() => {
    importCancelRef.current = true;
    importRunIdRef.current += 1;
    const partial = importPartialResultsRef.current.filter(Boolean);
    const matched = partial.filter((r) => r.song).length;
    setImportJob((prev) => ({
      ...prev,
      status: 'ready',
      preview: partial,
      currentLabel: '',
    }));
    showToast(`Stopped — ${matched} of ${partial.length} matched so far`, 'info');
  }, [showToast]);

  const clearImportPreview = useCallback(() => {
    importPartialResultsRef.current = [];
    setImportJob((prev) => ({
      ...prev,
      status: 'idle',
      preview: null,
      current: 0,
      total: 0,
      currentLabel: '',
      truncationNotice: '',
    }));
  }, []);

  const startBackgroundTextImport = useCallback(async () => {
    if (!user) {
      setAuthError('');
      setAuthNotice('Sign in with Google or email to upload and import playlists.');
      setIsImportOpen(false);
      setIsAuthModalOpen(true);
      return;
    }
    const entries = parseImportEntries(importJob.textValue, importJob.artistFilter);
    if (entries.length === 0) {
      showToast('Add at least one song title', 'info');
      return;
    }

    const runId = ++importRunIdRef.current;
    importCancelRef.current = false;
    const defaultName =
      importJob.playlistName.trim() ||
      (importJob.artistFilter.trim()
        ? `${importJob.artistFilter.trim()} Mix`
        : `Imported ${new Date().toLocaleDateString()}`);

    setImportJob((prev) => ({
      ...prev,
      status: 'running',
      playlistName: defaultName,
      current: 0,
      total: entries.length,
      currentLabel: entries[0]?.raw || '',
      preview: null,
      truncationNotice: '',
    }));

    // 10-way parallel matching + duplicate-query batch cache + throttled UI updates (scales cleanly to 2,000+ songs!)
    const results: { originalQuery: string; song: Song | null; confidence?: number; alternatives?: Song[]; expectedArtist?: string }[] = new Array(entries.length);
    importPartialResultsRef.current = results;
    const batchCache = new Map<string, any>();
    const CONCURRENCY = 10;
    let nextIdx = 0;
    let completed = 0;
    let lastUiUpdate = 0;

    const worker = async () => {
      while (!importCancelRef.current && importRunIdRef.current === runId) {
        const i = nextIdx++;
        if (i >= entries.length) break;
        const entry = entries[i];
        const key = `${entry.artist || ''}|${entry.title}|${importJob.artistFilter.trim()}`.toLowerCase();
        try {
          let data = batchCache.get(key);
          if (!data) {
            data = await safeFetch('/api/import/match', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: entry.title,
                artist: entry.artist || '',
                artistFilter: importJob.artistFilter.trim(),
                durationSeconds: entry.durationSeconds || 0,
                query: entry.raw,
              }),
            });
            batchCache.set(key, data);
          }
          results[i] = {
            originalQuery: entry.raw,
            song: data.bestMatch || null,
            confidence: typeof data.confidence === 'number' ? data.confidence : undefined,
            alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
            expectedArtist: entry.artist,
          };
        } catch {
          results[i] = { originalQuery: entry.raw, song: null, confidence: 0, alternatives: [] };
        }
        completed++;
        const now = Date.now();
        if (
          !importCancelRef.current &&
          importRunIdRef.current === runId &&
          (now - lastUiUpdate > 250 || completed === entries.length)
        ) {
          lastUiUpdate = now;
          setImportJob((prev) => ({
            ...prev,
            current: completed,
            total: entries.length,
            currentLabel: entry.raw,
          }));
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, entries.length) }, () => worker()));

    if (importCancelRef.current || importRunIdRef.current !== runId) return;
    const matchedCount = results.filter((r) => r?.song).length;
    setImportJob((prev) => ({
      ...prev,
      status: 'ready',
      preview: results,
      currentLabel: '',
    }));
    showToast(`Import ready: ${matchedCount} of ${results.length} matched`, 'success');
  }, [importJob.textValue, importJob.artistFilter, importJob.playlistName, safeFetch, showToast, user]);

  const startBackgroundYoutubeImport = useCallback(async () => {
    if (!user) {
      setAuthError('');
      setAuthNotice('Sign in with Google or email to upload and import playlists.');
      setIsImportOpen(false);
      setIsAuthModalOpen(true);
      return;
    }
    const raw = importJob.youtubeUrl.trim();
    if (!raw) return;
    let listId = raw;
    try {
      if (listId.includes('http')) {
        const parsed = new URL(listId);
        listId = parsed.searchParams.get('list') || '';
      }
    } catch {}
    if (!listId) {
      showToast('Enter a valid YouTube playlist URL or ID', 'error');
      return;
    }

    const runId = ++importRunIdRef.current;
    importCancelRef.current = false;
    setImportJob((prev) => ({
      ...prev,
      status: 'running',
      current: 0,
      total: 1,
      currentLabel: 'Fetching YouTube playlist...',
      preview: null,
    }));

    try {
      const data = await safeFetch(`/api/playlist/${encodeURIComponent(listId)}`);
      if (importCancelRef.current || importRunIdRef.current !== runId) return;
      const items: Song[] = data.items || [];
      if (items.length === 0) {
        setImportJob((prev) => ({ ...prev, status: 'idle', currentLabel: '' }));
        showToast('No playable songs found in that playlist', 'error');
      } else {
        setImportJob((prev) => ({
          ...prev,
          status: 'ready',
          playlistName: prev.playlistName.trim() || 'YouTube Playlist',
          preview: items.map((song) => ({
            originalQuery: formatSongDisplay(song).title,
            song,
            confidence: 100,
          })),
          current: 1,
          total: 1,
          currentLabel: '',
        }));
        showToast(`Import ready: ${items.length} songs loaded`, 'success');
      }
    } catch (err: any) {
      if (importCancelRef.current || importRunIdRef.current !== runId) return;
      setImportJob((prev) => ({ ...prev, status: 'idle', currentLabel: '' }));
      showToast(err.message || 'Could not load playlist', 'error');
    }
  }, [importJob.youtubeUrl, safeFetch, showToast]);

  const nextSong = useCallback(() => {
    // Detect quick manual skip (<15s played) to gently down-weight artists you skip
    const elapsedMs = Date.now() - playStartTimeRef.current;
    if (currentSongRef.current && playStartTimeRef.current > 0 && elapsedMs < 15_000 && elapsedMs > 1200) {
      recordTasteSignal(currentSongRef.current, 'skip');
    }
    clearStuckTimer();
    const list = playlistRef.current;
    const idx = currentIndexRef.current;
    if (list.length === 0) {
      const pool = discoverySongsRef.current;
      if (pool.length > 0) playSong(pool[Math.floor(Math.random() * pool.length)], pool);
      return;
    }
    if (isRepeatRef.current) {
      seekTo(0);
      playerRef.current?.playVideo?.();
      return;
    }
    let nextIdx: number;
    if (isShuffleRef.current && list.length > 1) {
      do { nextIdx = Math.floor(Math.random() * list.length); } while (nextIdx === idx);
    } else if (idx >= list.length - 1) {
      if (settings.autoplaySimilar) {
        const pool = likedSongsRef.current.length > 0 ? likedSongsRef.current : discoverySongsRef.current;
        const fresh = pool.filter((s) => s.id !== list[idx]?.id);
        if (fresh.length > 0) {
          const pick = fresh[Math.floor(Math.random() * fresh.length)];
          playSong(pick, [...list, pick]);
          return;
        }
      }
      nextIdx = 0;
    } else {
      nextIdx = idx + 1;
    }
    playSong(list[nextIdx]);
  }, [playSong]);

  const prevSong = useCallback(() => {
    clearStuckTimer();
    if (currentTime > 4) {
      seekTo(0);
      return;
    }
    const list = playlistRef.current;
    const idx = currentIndexRef.current;
    if (list.length === 0) return;
    const prevIdx = isShuffleRef.current && list.length > 1
      ? Math.floor(Math.random() * list.length)
      : (idx - 1 + list.length) % list.length;
    playSong(list[prevIdx]);
  }, [currentTime, playSong]);

  useEffect(() => { nextSongRef.current = nextSong; }, [nextSong]);

  const shufflePlay = (songs: Song[]) => {
    if (songs.length === 0) return;
    const shuffled = [...songs].sort(() => Math.random() - 0.5);
    setIsShuffle(true);
    playSong(shuffled[0], shuffled);
  };

  // --- Search & Navigation Actions ---
  const runSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? searchQuery).trim();
    if (!q) return;
    setSearchQuery(q);
    setShowSuggestions(false);
    setIsSearchOpen(true);
    setIsSearching(true);
    try {
      const [data, albumData] = await Promise.all([
        safeFetch(`/api/search?q=${encodeURIComponent(q)}`),
        safeFetch(`/api/albums?q=${encodeURIComponent(q)}`).catch(() => ({ items: [] })),
      ]);
      const items = data.items || [];

      // Case-insensitive search across BOTH playlist title AND creator's username!
      let firestorePlaylists: any[] = [];
      try {
        const snap = await getDocs(queryFirestore(collection(db, 'public_playlists'), limit(100)));
        const lowerQ = q.toLowerCase();
        firestorePlaylists = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as any))
          .filter(
            (p) =>
              String(p.title || '').toLowerCase().includes(lowerQ) ||
              String(p.username || '').toLowerCase().includes(lowerQ) ||
              String(p.description || '').toLowerCase().includes(lowerQ)
          )
          .map((p) => ({
            ...p,
            type: 'public_playlist',
            thumbnail: p.songs?.[0]?.thumbnail || '',
          }));
      } catch {}

      const ytAlbums = items.filter((i: any) => i.type === 'album');
      const seenAlbumIds = new Set(ytAlbums.map((a: any) => a.id));
      const mergedAlbums = [
        ...ytAlbums,
        ...(albumData.items || []).filter((a: any) => !seenAlbumIds.has(a.id)),
      ].slice(0, 16);

      setSearchResults({
        songs: items.filter((i: any) => i.type === 'video' && isSongEntry(i)),
        artists: items.filter((i: any) => i.type === 'channel'),
        albums: mergedAlbums,
        playlists: [...firestorePlaylists, ...items.filter((i: any) => i.type === 'playlist')],
      });
    } catch (err: any) {
      showToast(err.message || 'Search failed', 'error');
    } finally {
      setIsSearching(false);
    }
  };

  const viewArtist = async (artistName: string) => {
    const cleaned = cleanArtistName(artistName);
    setSelectedArtist(cleaned);
    setViewingSection('artist');
    setIsSearchOpen(false);
    setListFilter('');
    setIsArtistLoading(true);
    setArtistAvatar('');
    setArtistSongs([]);
    setArtistAlbums([]);
    try {
      const [songsData, infoData] = await Promise.all([
        safeFetch(`/api/artist?name=${encodeURIComponent(cleaned)}`),
        safeFetch(`/api/artist/info?name=${encodeURIComponent(cleaned)}`).catch(() => ({ thumbnail: '' })),
      ]);
      setArtistSongs((songsData.items || []).filter(isSongEntry));
      setArtistAlbums(Array.isArray(songsData.albums) ? songsData.albums : []);
      setArtistAvatar(infoData.thumbnail || '');
    } catch {
      showToast('Could not load artist', 'error');
    } finally {
      setIsArtistLoading(false);
    }
  };

  const viewPlaylist = (pl: Playlist, publicMeta: { id: string; userId?: string; title?: string } | null = null) => {
    setSelectedPlaylist(pl);
    setSelectedPublicMeta(publicMeta);
    setViewingSection('playlist');
    setIsSearchOpen(false);
    setListFilter('');
    setPlaylistVisibleCount(120);
    setSortOrder(settings.defaultSort);
  };

  const openYouTubePlaylist = async (id: string, title: string) => {
    try {
      const data = await safeFetch(`/api/playlist/${encodeURIComponent(id)}`);
      const songs = (data.items || []).filter(isSongEntry);
      viewPlaylist({ name: title, songs });
    } catch {
      showToast('Could not open playlist', 'error');
    }
  };

  const openCuratedPlaylist = async (meta: CuratedPlaylistMeta) => {
    if (loadingCuratedSlug) return;
    setLoadingCuratedSlug(meta.slug);
    try {
      const data = await safeFetch(`/api/curated-playlist/${encodeURIComponent(meta.slug)}`);
      const songs = (data.songs || []).filter(isSongEntry);
      if (songs.length === 0) {
        showToast(`Could not load "${meta.title}"`, 'error');
        return;
      }
      viewPlaylist({
        name: data.title || meta.title,
        songs,
      });
    } catch {
      showToast(`Could not load "${meta.title}"`, 'error');
    } finally {
      setLoadingCuratedSlug(null);
    }
  };

  const updatePlaylistCover = (playlistName: string, coverUrl?: string) => {
    if (!requireAuth('customize playlist covers')) return;
    localUpdateTimestamp.current = Date.now();
    setPlaylists((prev) =>
      prev.map((p) => (p.name === playlistName ? { ...p, coverUrl: coverUrl || undefined } : p))
    );
    setSelectedPlaylist((prev) =>
      prev && prev.name === playlistName ? { ...prev, coverUrl: coverUrl || undefined } : prev
    );
    showToast(coverUrl ? 'Updated playlist cover' : 'Reset to auto collage', 'success');
  };

  const openLyricsFor = (song: Song, context?: Song[]) => {
    if (viewingSection !== 'song') {
      lastNonSongSectionRef.current = viewingSection;
    }
    setSelectedSong(song);
    setViewingSection('song');
    setIsSearchOpen(false);
    if (rightPanel === 'lyrics') setRightPanel(null);
    if (currentSong?.id !== song.id) {
      playSong(song, context);
    }
  };

  // --- Auth Gate (Required before liking songs or creating playlists) ---
  const requireAuth = (actionLabel = 'save music'): boolean => {
    if (user) return true;
    setAuthError('');
    setAuthNotice(`Sign in with Google or email to ${actionLabel}.`);
    setIsAuthModalOpen(true);
    return false;
  };

  const openAddToPlaylistPicker = (song: Song) => {
    if (!requireAuth('add songs to playlists')) return;
    setSongToAddToPlaylist(song);
  };

  const openCreatePlaylistModal = () => {
    if (!requireAuth('create playlists')) return;
    setIsCreatePlaylistOpen(true);
  };

  const openImportModal = () => {
    if (!requireAuth('upload and import playlists')) return;
    setIsImportOpen(true);
  };

  const addToQueue = useCallback((song: Song) => {
    setPlaylist((prev) => [...prev, song]);
    const { title } = formatSongDisplay(song);
    showToast(`Added "${title}" to queue`, 'success');
  }, [showToast]);

  const cyclePlaybackRate = useCallback(() => {
    const rates = [0.75, 1, 1.25, 1.5, 2];
    setPlaybackRate((prev) => {
      const next = rates[(rates.indexOf(prev) + 1) % rates.length];
      try {
        playerRef.current?.setPlaybackRate?.(next);
      } catch {}
      showToast(`Playback speed: ${next}×`, 'info');
      return next;
    });
  }, [showToast]);

  const triggerDownload = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportPlaylistCsv = (name: string, songs: Song[]) => {
    const escape = (v: string) => `"${String(v || '').replace(/"/g, '""')}"`;
    const rows = [
      'Track Name,Artist Name(s),Duration (ms)',
      ...songs.map((s) => {
        const d = formatSongDisplay(s);
        const ms = (s.durationSeconds || 0) * 1000;
        return `${escape(d.title)},${escape(d.artist)},${ms}`;
      }),
    ];
    const safeName = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'playlist';
    triggerDownload(`${safeName}.csv`, rows.join('\n'), 'text/csv;charset=utf-8');
    showToast(`Exported "${name}" as CSV`, 'success');
  };

  const exportLibraryJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'Tune Trail',
      likedSongs,
      playlists,
      favoriteArtists,
      tasteProfile,
    };
    triggerDownload('tune-trail-backup.json', JSON.stringify(payload, null, 2), 'application/json');
    showToast('Downloaded library backup JSON', 'success');
  };

  const renamePlaylist = (oldName: string, newName: string) => {
    if (!requireAuth('rename playlists')) return;
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    if (playlists.some((p) => p.name.toLowerCase() === trimmed.toLowerCase())) {
      showToast('A playlist with that name already exists', 'error');
      return;
    }
    const existing = playlists.find((p) => p.name === oldName);
    localUpdateTimestamp.current = Date.now();
    setPlaylists((prev) => prev.map((p) => (p.name === oldName ? { ...p, name: trimmed } : p)));
    setSelectedPlaylist((prev) => (prev && prev.name === oldName ? { ...prev, name: trimmed } : prev));
    if (user && existing && isPlaylistPublic(existing)) {
      const creatorName = (settings.displayName || user.displayName || user.email?.split('@')[0] || 'Listener').trim();
      const targetId = existing.publicId || publicPlaylistDocId(user.uid, trimmed);
      savePublicPlaylistWithChunks(targetId, user.uid, creatorName, { ...existing, name: trimmed, isPublic: true, publicId: targetId }).catch(() => {});
    }
    showToast(`Renamed to "${trimmed}"`, 'success');
  };

  const saveQueueAsPlaylist = () => {
    if (!requireAuth('save your queue as a playlist')) return;
    if (playlist.length === 0) return;
    const name = `Queue · ${new Date().toLocaleDateString()}`;
    createPlaylist(name, playlist);
  };

  // --- Library CRUD (Auth-Gated + Duplicate Warning) ---
  const toggleLikeSong = (song: Song) => {
    if (!requireAuth('save liked songs')) return;
    localUpdateTimestamp.current = Date.now();
    const exists = likedSongs.some((s) => s.id === song.id);
    if (exists) {
      setLikedSongs((prev) => prev.filter((s) => s.id !== song.id));
      recordTasteSignal(song, 'unlike');
      const { title } = formatSongDisplay(song);
      showToast(`Removed "${title}" from Liked`, 'info');
      return;
    }
    if (settings.warnDuplicates && isSongDuplicateInList(song, likedSongs)) {
      setDuplicateWarning({ song, playlistName: 'Liked Songs' });
      return;
    }
    const { title } = formatSongDisplay(song);
    setLikedSongs((prev) => [{ ...song, addedAt: Date.now() }, ...prev]);
    recordTasteSignal(song, 'like');
    showToast(`Saved "${title}" to Liked`, 'success');
  };

  const toggleFavoriteArtist = (artistName: string, thumbnail = '') => {
    if (!requireAuth('follow artists')) return;
    localUpdateTimestamp.current = Date.now();
    setFavoriteArtists((prev) => {
      const exists = prev.some((a) => a.name === artistName);
      showToast(exists ? `Unfollowed ${artistName}` : `Following ${artistName}`, exists ? 'info' : 'success');
      return exists ? prev.filter((a) => a.name !== artistName) : [...prev, { name: artistName, thumbnail }];
    });
  };

  const createPlaylist = (name: string, songs: Song[] = [], coverUrl?: string) => {
    if (!requireAuth('create playlists')) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (userPlaylistsRef.current.some((p) => p.name.trim().toLowerCase() === key)) {
      showToast(`"${trimmed}" is already in your library`, 'info');
      return;
    }
    localUpdateTimestamp.current = Date.now();
    setPlaylists((prev) => {
      if (prev.some((p) => p.name.trim().toLowerCase() === key)) return prev;
      return [...prev, { name: trimmed, songs, createdAt: Date.now(), isPublic: false, ...(coverUrl ? { coverUrl } : {}) }];
    });
    showToast(`Created "${trimmed}"${songs.length ? ` with ${songs.length} songs` : ''}`, 'success');
  };

  const addSongToPlaylist = (song: Song, playlistName: string, force = false) => {
    if (!requireAuth('add songs to playlists')) return;
    if (playlistName === 'Liked Songs') {
      if (!force && settings.warnDuplicates && isSongDuplicateInList(song, likedSongs)) {
        setDuplicateWarning({ song, playlistName });
        return;
      }
      localUpdateTimestamp.current = Date.now();
      setLikedSongs((prev) => [{ ...song, addedAt: Date.now() }, ...prev]);
      showToast('Added to Liked Songs', 'success');
      return;
    }

    const target = playlists.find((p) => p.name === playlistName);
    if (!target) return;

    if (!force && settings.warnDuplicates && isSongDuplicateInList(song, target.songs)) {
      setSongToAddToPlaylist(null);
      setDuplicateWarning({ song, playlistName });
      return;
    }

    localUpdateTimestamp.current = Date.now();
    const stamped = { ...song, addedAt: Date.now() };
    setPlaylists((prev) =>
      prev.map((pl) => (pl.name === playlistName ? { ...pl, songs: [...pl.songs, stamped] } : pl))
    );
    setSelectedPlaylist((prev) =>
      prev && prev.name === playlistName ? { ...prev, songs: [...prev.songs, stamped] } : prev
    );
    setPlaylistRecs((prev) => prev.filter((s) => s.id !== song.id));
    setSongToAddToPlaylist(null);
    showToast(`Added to "${playlistName}"`, 'success');
  };

  const cleanDuplicatesIn = (target: 'liked' | 'playlist') => {
    if (!requireAuth('edit your library')) return;
    localUpdateTimestamp.current = Date.now();
    if (target === 'liked') {
      const { cleaned, removedCount } = removeDuplicatesKeepFirst(likedSongs);
      setLikedSongs(cleaned);
      showToast(removedCount > 0 ? `Removed ${removedCount} duplicate${removedCount === 1 ? '' : 's'}` : 'No duplicates found', 'success');
    } else if (selectedPlaylist) {
      const { cleaned, removedCount } = removeDuplicatesKeepFirst(selectedPlaylist.songs);
      setPlaylists((prev) => prev.map((p) => (p.name === selectedPlaylist.name ? { ...p, songs: cleaned } : p)));
      setSelectedPlaylist({ ...selectedPlaylist, songs: cleaned });
      showToast(removedCount > 0 ? `Removed ${removedCount} duplicate${removedCount === 1 ? '' : 's'}` : 'No duplicates found', 'success');
    }
  };

  const removeFromPlaylist = (song: Song, playlistName: string, indexOverride?: number) => {
    if (!requireAuth('edit your library')) return;
    localUpdateTimestamp.current = Date.now();
    if (playlistName === 'Liked Songs') {
      const prevLiked = likedSongs;
      setLikedSongs((prev) =>
        typeof indexOverride === 'number'
          ? prev.filter((_, i) => i !== indexOverride)
          : prev.filter((s) => s.id !== song.id)
      );
      showToast('Removed from Liked Songs', 'info', () => {
        localUpdateTimestamp.current = Date.now();
        setLikedSongs(prevLiked);
      });
      return;
    }
    const prevPlaylists = playlists;
    const prevSelected = selectedPlaylist;
    setPlaylists((prev) =>
      prev.map((pl) =>
        pl.name === playlistName
          ? {
              ...pl,
              songs:
                typeof indexOverride === 'number'
                  ? pl.songs.filter((_, i) => i !== indexOverride)
                  : pl.songs.filter((s) => s.id !== song.id),
            }
          : pl
      )
    );
    setSelectedPlaylist((prev) =>
      prev && prev.name === playlistName
        ? {
            ...prev,
            songs:
              typeof indexOverride === 'number'
                ? prev.songs.filter((_, i) => i !== indexOverride)
                : prev.songs.filter((s) => s.id !== song.id),
          }
        : prev
    );
    showToast(`Removed from "${playlistName}"`, 'info', () => {
      localUpdateTimestamp.current = Date.now();
      setPlaylists(prevPlaylists);
      setSelectedPlaylist(prevSelected);
    });
  };

  const isPlaylistPublic = useCallback(
    (pl: Playlist): boolean => {
      if (pl.isPublic === true) return true;
      if (pl.isPublic === false) return false;
      if (!user) return false;
      const lower = pl.name.trim().toLowerCase();
      return communityPlaylists.some(
        (cp) => cp.userId === user.uid && String(cp.title || '').trim().toLowerCase() === lower
      );
    },
    [user, communityPlaylists]
  );

  const deletePlaylist = (name: string) => {
    const key = name.trim().toLowerCase();
    const target = playlists.find((p) => p.name.trim().toLowerCase() === key);
    localUpdateTimestamp.current = Date.now();
    setPlaylists((prev) => prev.filter((p) => p.name.trim().toLowerCase() !== key));
    setSelectedPlaylist(null);
    setSelectedPublicMeta(null);
    setViewingSection('library');
    if (user) {
      // Immediately wipe from local Users cache so it vanishes from the profile right away
      setCommunityPlaylists((prev) =>
        prev.filter((cp) => !(cp.userId === user.uid && String(cp.title || '').trim().toLowerCase() === key))
      );
      // Immediately delete both the user's private playlist doc AND any matching public copies (including legacy IDs)
      deleteUserPlaylistDocWithChunks(user.uid, target?.name || name).catch(() => {});
      removeUserPublicCopiesByTitle(user.uid, target?.name || name, target?.publicId).catch(() => {});
    }
    showToast(`Deleted "${name}"`, 'info');
  };

  const deletePublicPlaylistEntry = async (pl: CommunityUserPlaylist) => {
    if (!requireAuth('remove playlists from your profile')) return;
    if (!pl?.id) return;
    if (!pl.userId || pl.userId !== user!.uid) {
      showToast('You can only remove your own playlists', 'error');
      return;
    }
    const titleLower = String(pl.title || '').trim().toLowerCase();
    setCommunityPlaylists((prev) => prev.filter((cp) => !(cp.id === pl.id && cp.userId === user!.uid)));
    localUpdateTimestamp.current = Date.now();
    setPlaylists((prev) =>
      prev.map((p) =>
        p.publicId === pl.id || (titleLower && p.name.trim().toLowerCase() === titleLower)
          ? { ...p, isPublic: false, publicId: undefined }
          : p
      )
    );
    if (selectedPublicMeta?.id === pl.id) {
      setSelectedPlaylist(null);
      setSelectedPublicMeta(null);
      setViewingSection('users');
    }
    try {
      await deletePublicPlaylistWithChunks(pl.id);
      if (titleLower) {
        await removeUserPublicCopiesByTitle(user!.uid, String(pl.title || ''), pl.id);
      }
      showToast(`Removed "${pl.title || 'playlist'}" from your profile`, 'info');
    } catch (err: any) {
      showToast(err.message || 'Could not remove playlist from profile', 'error');
    }
  };

  const togglePlaylistPrivacy = async (pl: Playlist) => {
    if (!requireAuth('change playlist privacy')) return;
    const currentlyPublic = isPlaylistPublic(pl);
    if (currentlyPublic) {
      localUpdateTimestamp.current = Date.now();
      setPlaylists((prev) =>
        prev.map((p) => (p.name === pl.name ? { ...p, isPublic: false, publicId: undefined } : p))
      );
      setSelectedPlaylist((prev) =>
        prev && prev.name === pl.name ? { ...prev, isPublic: false, publicId: undefined } : prev
      );
      try {
        await removeUserPublicCopiesByTitle(user!.uid, pl.name, pl.publicId);
        showToast(`"${pl.name}" is now private`, 'info');
      } catch (err: any) {
        showToast(err.message || 'Could not make playlist private', 'error');
      }
      return;
    }

    try {
      const targetId = pl.publicId || publicPlaylistDocId(user!.uid, pl.name);
      const creatorName = (settings.displayName || user!.displayName || user!.email?.split('@')[0] || 'Listener').trim();
      await savePublicPlaylistWithChunks(targetId, user!.uid, creatorName, { ...pl, isPublic: true, publicId: targetId });
      localUpdateTimestamp.current = Date.now();
      setPlaylists((prev) =>
        prev.map((p) => (p.name === pl.name ? { ...p, isPublic: true, publicId: targetId } : p))
      );
      setSelectedPlaylist((prev) =>
        prev && prev.name === pl.name ? { ...prev, isPublic: true, publicId: targetId } : prev
      );
      showToast(`"${pl.name}" is now public`, 'success');
    } catch (err: any) {
      showToast(err.message || 'Could not make playlist public', 'error');
    }
  };

  // --- Spotify Import Handlers (Auth-gated + FREE public link importer!) ---
  const connectSpotify = async () => {
    if (!requireAuth('connect Spotify and import playlists')) return;
    setSpotifyError('');
    try {
      const data = await safeFetch('/api/auth/spotify');
      const popup = window.open(data.url, 'spotify-auth', 'width=500,height=650');
      if (!popup) showToast('Popup blocked — allow popups for Spotify login', 'error');
    } catch (err: any) {
      const msg = err.message || 'Spotify login failed';
      setSpotifyError(msg);
      showToast(msg, 'error');
    }
  };

  const logoutSpotify = async () => {
    await safeFetch('/api/auth/spotify/logout').catch(() => {});
    setIsSpotifyAuthenticated(false);
    setSpotifyPlaylists([]);
    setSpotifyTracks([]);
    setSelectedSpotifyPlaylist(null);
    setSpotifyError('');
    showToast('Spotify disconnected', 'info');
  };

  const fetchSpotifyTracks = async (pl: any) => {
    setSelectedSpotifyPlaylist(pl);
    setIsSpotifyTracksLoading(true);
    setSpotifyError('');
    try {
      const data = await safeFetch(`/api/spotify/playlists/${pl.id}/tracks`);
      setSpotifyTracks(data.items || []);
    } catch (err: any) {
      const msg = err.message || 'Failed to load Spotify tracks';
      setSpotifyError(msg);
      showToast(msg, 'error');
    } finally {
      setIsSpotifyTracksLoading(false);
    }
  };

  const runBackgroundSpotifyMatch = async (
    tracks: { title: string; artist: string; durationSeconds?: number }[],
    name: string,
    truncationNotice = ''
  ) => {
    if (!requireAuth('upload and import playlists')) return;
    if (tracks.length === 0) {
      showToast('No tracks found to import', 'error');
      return;
    }

    const runId = ++importRunIdRef.current;
    importCancelRef.current = false;
    setImportJob((prev) => ({
      ...prev,
      status: 'running',
      playlistName: name || 'Spotify Import',
      current: 0,
      total: tracks.length,
      currentLabel: `${tracks[0].artist ? `${tracks[0].artist} - ` : ''}${tracks[0].title}`,
      preview: null,
      truncationNotice,
    }));

    // 10-way parallel Spotify matching + batch cache + throttled progress updates (fast even for 2,000+ songs!)
    const results: { originalQuery: string; song: Song | null; confidence?: number; alternatives?: Song[]; expectedArtist?: string }[] = new Array(tracks.length);
    importPartialResultsRef.current = results;
    const batchCache = new Map<string, any>();
    const CONCURRENCY = 10;
    let nextIdx = 0;
    let completed = 0;
    let lastUiUpdate = 0;

    const worker = async () => {
      while (!importCancelRef.current && importRunIdRef.current === runId) {
        const i = nextIdx++;
        if (i >= tracks.length) break;
        const t = tracks[i];
        const label = t.artist ? `${t.artist} - ${t.title}` : t.title;
        const key = `${t.artist || ''}|${t.title}`.toLowerCase();
        try {
          let data = batchCache.get(key);
          if (!data) {
            data = await safeFetch('/api/import/match', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                title: t.title,
                artist: t.artist || '',
                durationSeconds: t.durationSeconds || 0,
                query: label,
              }),
            });
            batchCache.set(key, data);
          }
          results[i] = {
            originalQuery: label,
            song: data.bestMatch || null,
            confidence: typeof data.confidence === 'number' ? data.confidence : undefined,
            alternatives: Array.isArray(data.alternatives) ? data.alternatives : [],
            expectedArtist: t.artist,
          };
        } catch {
          results[i] = { originalQuery: label, song: null, confidence: 0, alternatives: [] };
        }
        completed++;
        const now = Date.now();
        if (
          !importCancelRef.current &&
          importRunIdRef.current === runId &&
          (now - lastUiUpdate > 250 || completed === tracks.length)
        ) {
          lastUiUpdate = now;
          setImportJob((prev) => ({
            ...prev,
            current: completed,
            total: tracks.length,
            currentLabel: label,
          }));
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tracks.length) }, () => worker()));

    if (importCancelRef.current || importRunIdRef.current !== runId) return;
    const matchedCount = results.filter((r) => r?.song).length;
    setImportJob((prev) => ({ ...prev, status: 'ready', preview: results, currentLabel: '' }));
    showToast(`Spotify import ready: ${matchedCount} of ${results.length} matched`, 'success');
  };

  const importSpotifyTracksToPlaylist = async (tracks: any[], name: string) => {
    if (!requireAuth('upload and import playlists')) return;
    const normalized = tracks
      .map((item) => {
        const t = item.track || item;
        if (!t?.name) return null;
        return {
          title: String(t.name),
          artist: String(t.artists?.[0]?.name || ''),
          durationSeconds: Number(t.duration_ms) > 1000 ? Math.round(Number(t.duration_ms) / 1000) : 0,
        };
      })
      .filter((t): t is { title: string; artist: string; durationSeconds: number } => t !== null);
    await runBackgroundSpotifyMatch(normalized, name);
  };

  const importManualSpotify = async (url: string) => {
    if (!requireAuth('upload and import playlists')) return;
    if (!url.trim()) {
      showToast('Paste a public Spotify playlist, album, or track link', 'info');
      return;
    }
    try {
      const data = await safeFetch(`/api/spotify/public?url=${encodeURIComponent(url.trim())}`);
      if (Array.isArray(data.tracks) && data.tracks.length > 0) {
        const notice = data.truncated && data.source === 'embed'
          ? `Spotify's public link preview only shares the first 100 songs. To import all 2,000+ songs at once, export a free CSV (e.g. via Exportify) and upload it under Text or CSV.`
          : '';
        await runBackgroundSpotifyMatch(data.tracks, data.name || 'Spotify Import', notice);
        return;
      }
      showToast('No tracks found in that Spotify link', 'error');
    } catch (err: any) {
      showToast(err.message || 'Could not load Spotify link. Make sure it is public.', 'error');
    }
  };

  // Global keyboard shortcuts (desktop convenience — ignores text inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

      if (e.key === 'Escape') {
        setIsSettingsOpen(false);
        setIsStatsOpen(false);
        setIsShortcutsOpen(false);
        setIsRenameOpen(false);
        setIsAccountMenuOpen(false);
        setIsSleepTimerOpen(false);
        setShowSuggestions(false);
        return;
      }
      if (isTyping) return;

      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutsOpen((v) => !v);
      } else if (e.key === '/') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('header input')?.focus();
      } else if (e.code === 'Space') {
        if (currentSongRef.current) {
          e.preventDefault();
          togglePlay();
        }
      } else if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        nextSongRef.current();
      } else if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        prevSong();
      } else if (e.key === 'ArrowRight') {
        if (currentSongRef.current) {
          e.preventDefault();
          seekTo(Math.min(duration || 0, currentTime + 10));
        }
      } else if (e.key === 'ArrowLeft') {
        if (currentSongRef.current) {
          e.preventDefault();
          seekTo(Math.max(0, currentTime - 10));
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setVolume((v) => Math.min(100, v + 5));
        setIsMuted(false);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setVolume((v) => Math.max(0, v - 5));
      } else if (e.key.toLowerCase() === 'm') {
        setIsMuted((m) => !m);
      } else if (e.key.toLowerCase() === 's') {
        setIsShuffle((v) => !v);
      } else if (e.key.toLowerCase() === 'r') {
        setIsRepeat((v) => !v);
      } else if (e.key.toLowerCase() === 'l' && currentSongRef.current) {
        toggleLikeSong(currentSongRef.current);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentTime, duration]);

  // --- Firebase Auth Actions (Google + Any Email) ---
  const mapAuthError = (err: any): string => {
    const code = err?.code || '';
    if (code === 'auth/operation-not-allowed') {
      return 'Email/password sign-in needs to be enabled in Firebase Console (Authentication → Sign-in method → Email/Password). Use Google Sign-In for now.';
    }
    if (code === 'auth/email-already-in-use') return 'An account with this email already exists. Try signing in instead.';
    if (code === 'auth/invalid-email') return 'Please enter a valid email address.';
    if (code === 'auth/weak-password') return 'Password must be at least 6 characters.';
    if (code === 'auth/invalid-credential' || code === 'auth/wrong-password' || code === 'auth/user-not-found') {
      return 'Incorrect email or password.';
    }
    if (code === 'auth/popup-closed-by-user') return 'Sign-in popup was closed before finishing.';
    return err?.message || 'Authentication failed. Please try again.';
  };

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setIsAuthLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      setIsAuthModalOpen(false);
      setAuthNotice('');
      showToast('Signed in with Google', 'success');
    } catch (err: any) {
      setAuthError(mapAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleEmailAuth = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const trimmedEmail = authEmail.trim();
    if (!trimmedEmail.includes('@')) {
      setAuthError('Please enter a valid email address.');
      return;
    }
    setIsAuthLoading(true);
    try {
      if (authMode === 'signin') {
        await signInWithEmailAndPassword(auth, trimmedEmail, authPassword);
      } else {
        await createUserWithEmailAndPassword(auth, trimmedEmail, authPassword);
      }
      setIsAuthModalOpen(false);
      setAuthNotice('');
      setAuthPassword('');
      showToast(authMode === 'signin' ? 'Welcome back' : 'Account created', 'success');
    } catch (err: any) {
      setAuthError(mapAuthError(err));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setIsAccountMenuOpen(false);
    showToast('Signed out', 'info');
  };

  const updateSettings = (patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.defaultSort) setSortOrder(patch.defaultSort);
      return next;
    });
  };

  const handleSaveTaste = (profile: TasteProfile) => {
    localUpdateTimestamp.current = Date.now();
    try {
      Object.keys(sessionStorage)
        .filter((k) => k.startsWith('recsCache:'))
        .forEach((k) => sessionStorage.removeItem(k));
    } catch {}
    setTasteProfile(profile);
    setIsTasteModalOpen(false);
    setRecsRefreshTick((t) => t + 1);
    showToast('Taste saved — updating your picks', 'success');
  };

  const likedSongIds = useMemo(() => new Set(likedSongs.map((s) => s.id)), [likedSongs]);

  const filterAndSortSongs = useCallback(
    (list: Song[]) => {
      const q = listFilter.trim().toLowerCase();
      const filtered = q
        ? list.filter((s) => {
            const d = formatSongDisplay(s);
            return d.title.toLowerCase().includes(q) || d.artist.toLowerCase().includes(q);
          })
        : list;
      return sortSongs(filtered, sortOrder);
    },
    [listFilter, sortOrder]
  );

  const likedDuplicates = useMemo(() => findDuplicatesInList(likedSongs), [likedSongs]);
  const selectedPlaylistDuplicates = useMemo(
    () => (selectedPlaylist ? findDuplicatesInList(selectedPlaylist.songs) : []),
    [selectedPlaylist]
  );
  const filteredCommunityPlaylists = useMemo(() => {
    const q = communityFilter.trim().toLowerCase();
    if (!q) return communityPlaylists;
    return communityPlaylists.filter(
      (pl) =>
        String(pl.title || '').toLowerCase().includes(q) ||
        String(pl.username || '').toLowerCase().includes(q) ||
        String(pl.description || '').toLowerCase().includes(q)
    );
  }, [communityPlaylists, communityFilter]);

  const currentDisplay = currentSong ? formatSongDisplay(currentSong) : null;
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeCurrentTime = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
  const safeVolume = Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) : 80;
  const progressPct = safeDuration > 0 ? Math.min(100, (safeCurrentTime / safeDuration) * 100) : 0;
  const isCurrentLiked = currentSong ? likedSongIds.has(currentSong.id) : false;

  const navigate = (section: ViewSection) => {
    setIsSearchOpen(false);
    setListFilter('');
    setViewingSection(section);
    if (isMobile) setIsSidebarOpen(false);
  };

  const renderSortAndFilterBar = (
    placeholder: string,
    extraRight?: ReactNode
  ) => (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="relative flex-1 min-w-[180px] max-w-xs">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
        <input
          type="text"
          value={listFilter}
          onChange={(e) => setListFilter(e.target.value)}
          placeholder={placeholder}
          className="w-full h-9 pl-8 pr-7 rounded-lg bg-surface border border-line focus:border-accent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
        />
        {listFilter && (
          <button
            type="button"
            onClick={() => setListFilter('')}
            aria-label="Clear filter"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
          >
            <X size={13} />
          </button>
        )}
      </div>

      <div className="inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg bg-surface border border-line text-xs text-ink-muted shrink-0">
        <ArrowUpDown size={13} className="text-ink-faint" />
        <select
          value={sortOrder}
          onChange={(e) => setSortOrder(e.target.value as SortOption)}
          aria-label="Sort songs"
          className="bg-transparent text-xs font-medium text-ink focus:outline-none cursor-pointer"
        >
          {SORT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id} className="bg-sidebar text-ink">
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {extraRight}
    </div>
  );

  if (!isAuthReady) {
    return (
      <div className="fixed inset-0 bg-canvas flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-ink-muted">
          <BrandLogo size="lg" showWordmark={false} />
          <span className="text-xs font-medium tracking-wide">Tune Trail</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-canvas text-ink">
      {/* Full-Width Top Bar — keeps sidebar toggle pinned in the exact same position open or closed */}
      <header className="relative h-[60px] shrink-0 px-3 sm:px-5 border-b border-line flex items-center justify-between gap-2.5 sm:gap-4 bg-sidebar/95 backdrop-blur-md z-40">
        {importJob.status === 'running' && (
          <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/[0.04] pointer-events-none">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{
                width: `${importJob.total > 0 ? Math.min(100, Math.round((importJob.current / importJob.total) * 100)) : 20}%`,
              }}
            />
          </div>
        )}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setIsSidebarOpen((v) => !v)}
            aria-label={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            title={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.07] transition-colors shrink-0"
          >
            {isSidebarOpen ? <PanelLeftClose size={18} /> : <PanelLeft size={18} />}
          </button>

          <button
            type="button"
            onClick={() => navigate('home')}
            className="hover:opacity-90 transition-opacity shrink-0 flex items-center"
          >
            <BrandLogo size="sm" showWordmark={!isMobile} />
          </button>
        </div>

        {/* Search bar with explicit Search button */}
        <div className="relative flex-1 max-w-xl search-box">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch();
            }}
            className="relative flex items-center gap-1.5"
          >
            <div className="relative flex-1 min-w-0">
              <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setShowSuggestions(true)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setShowSuggestions(true);
                }}
                placeholder={isMobile ? 'Search music or users' : "Search songs, artists, albums, or users' playlists"}
                className="w-full h-9 pl-9 pr-8 rounded-full bg-surface border border-line focus:border-accent text-[13.5px] text-ink placeholder:text-ink-faint focus:outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSuggestions([]);
                    setIsSearchOpen(false);
                  }}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <button
              type="submit"
              aria-label="Search"
              className="h-9 px-3.5 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Search size={14} />
              <span className="hidden sm:inline">Search</span>
            </button>
          </form>

          {showSuggestions && suggestions.length > 0 && (
            <div className="absolute top-11 left-0 right-0 bg-surface border border-line rounded-xl shadow-2xl overflow-hidden z-50 divide-y divide-white/[0.04]">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => runSearch(s)}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] text-ink-muted hover:text-ink hover:bg-white/[0.05] transition-colors"
                >
                  <Search size={13} className="text-ink-faint shrink-0" />
                  <span className="truncate">{s}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right controls */}
        <div className="relative flex items-center gap-1.5 shrink-0">
          {importJob.status === 'running' && (
            <button
              type="button"
              onClick={() => setIsImportOpen(true)}
              title={`Importing in background (${importJob.current}/${importJob.total})`}
              aria-label="Import running in background"
              className="h-9 px-2.5 rounded-lg bg-accent/15 hover:bg-accent/25 border border-accent/30 text-accent text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Loader2 size={14} className="animate-spin shrink-0" />
              <span className="hidden md:inline tabular-nums">
                Running {importJob.current}/{importJob.total}
              </span>
            </button>
          )}
          {importJob.status === 'ready' && importJob.preview && (
            <button
              type="button"
              onClick={() => setIsImportOpen(true)}
              title="Import finished — click to review and save"
              aria-label="Import ready to review"
              className="h-9 px-2.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Check size={14} className="shrink-0" />
              <span className="hidden md:inline">Import ready</span>
            </button>
          )}
          {!isMobile && (
            <button
              type="button"
              onClick={() => setIsSleepTimerOpen(true)}
              title="Sleep timer"
              aria-label="Sleep timer"
              className={`h-9 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                sleepTimer ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
              }`}
            >
              <Clock size={15} />
              {sleepTimer ? <span className="tabular-nums">{sleepTimer}m</span> : null}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsSettingsOpen(true)}
            title="Settings"
            aria-label="Open settings"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] transition-colors shrink-0"
          >
            <Settings size={16} />
          </button>

          <button
            type="button"
            onClick={() => setIsAccountMenuOpen((v) => !v)}
            aria-label="Account menu"
            className="h-9 px-2.5 rounded-full flex items-center gap-2 bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink transition-colors whitespace-nowrap shrink-0"
          >
            {user?.photoURL ? (
              <img src={user.photoURL} alt={user.displayName || 'User'} className="w-5 h-5 rounded-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              <User size={15} className="text-ink-muted" />
            )}
            <span className="hidden sm:inline max-w-[100px] truncate">
              {user ? settings.displayName || user.displayName || user.email?.split('@')[0] : 'Sign in'}
            </span>
          </button>

          {isAccountMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setIsAccountMenuOpen(false)} />
              <div className="absolute right-0 top-11 w-56 bg-surface border border-line rounded-xl shadow-2xl py-1.5 z-50">
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    setIsTasteEditing(true);
                    setIsTasteModalOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <Sparkles size={14} className="text-accent" />
                  Edit music taste
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    setIsSettingsOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <Settings size={14} className="text-ink-muted" />
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    setIsStatsOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <BarChart3 size={14} className="text-ink-muted" />
                  Listening stats
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    setIsShortcutsOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <Keyboard size={14} className="text-ink-muted" />
                  Keyboard shortcuts
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    openImportModal();
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <Upload size={14} className="text-ink-muted" />
                  <span className="flex-1">Import / transfer playlists</span>
                  {!user && <Lock size={12} className="text-ink-faint shrink-0" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsAccountMenuOpen(false);
                    setIsSleepTimerOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                >
                  <Clock size={14} className="text-ink-muted" />
                  Sleep timer{sleepTimer ? ` (${sleepTimer}m)` : ''}
                </button>
                <div className="my-1 border-t border-line" />
                {user ? (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-red-400 hover:bg-red-500/10 transition-colors text-left"
                  >
                    <LogOut size={14} />
                    Sign out
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAccountMenuOpen(false);
                      setAuthNotice('');
                      setAuthError('');
                      setIsAuthModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-[13px] text-ink hover:bg-white/[0.06] transition-colors text-left"
                  >
                    <User size={14} className="text-ink-muted" />
                    Sign in to sync
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Main workspace row */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Mobile Sidebar Backdrop */}
        <AnimatePresence>
          {isMobile && isSidebarOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsSidebarOpen(false)}
              className="fixed inset-0 bg-black/65 backdrop-blur-sm z-[60]"
            />
          )}
        </AnimatePresence>

        {/* Collapsible Sidebar (CLOSED by default on startup!) */}
        <AnimatePresence initial={false}>
          {isSidebarOpen && (
            <motion.aside
              initial={isMobile ? { x: -260 } : { width: 0, opacity: 0 }}
              animate={isMobile ? { x: 0 } : { width: 248, opacity: 1 }}
              exit={isMobile ? { x: -260 } : { width: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className={
                isMobile
                  ? 'fixed top-0 bottom-0 left-0 w-[260px] z-[70] bg-sidebar border-r border-line flex flex-col overflow-hidden shadow-2xl'
                  : 'shrink-0 bg-sidebar border-r border-line flex flex-col overflow-hidden'
              }
            >
              <div className={isMobile ? 'w-[260px] h-full flex flex-col' : 'w-[248px] h-full flex flex-col'}>
                {isMobile && (
                  <div className="px-4 h-[60px] border-b border-line flex items-center justify-between gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => navigate('home')}
                      className="inline-flex items-center hover:opacity-90 transition-opacity min-w-0"
                    >
                      <BrandLogo size="sm" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsSidebarOpen(false)}
                      aria-label="Close sidebar"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06] shrink-0"
                    >
                      <X size={17} />
                    </button>
                  </div>
                )}

                <nav className="px-3 py-3 space-y-1 shrink-0">
                  {([
                    { id: 'home', label: 'Home', icon: Home },
                    { id: 'library', label: 'Library', icon: Library },
                    { id: 'liked', label: 'Liked Songs', icon: Heart },
                    { id: 'users', label: 'Users', icon: Users },
                  ] as const).map((item) => {
                    const Icon = item.icon;
                    const active = !isSearchOpen && viewingSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(item.id)}
                        className={`w-full h-10 flex items-center gap-3 px-3 rounded-lg text-[13.5px] font-medium whitespace-nowrap text-left transition-colors ${
                          active ? 'bg-accent/15 text-ink' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="w-5 h-5 flex items-center justify-center shrink-0">
                          <Icon size={17} className={active ? 'text-accent' : ''} />
                        </span>
                        <span className="flex-1 truncate leading-none">{item.label}</span>
                        {item.id === 'liked' && likedSongs.length > 0 && (
                          <span className="text-[11px] text-ink-faint tabular-nums shrink-0">{likedSongs.length}</span>
                        )}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => {
                      if (isMobile) setIsSidebarOpen(false);
                      setIsSettingsOpen(true);
                    }}
                    className="w-full h-10 flex items-center gap-3 px-3 rounded-lg text-[13.5px] font-medium whitespace-nowrap text-left text-ink-muted hover:text-ink hover:bg-white/[0.05] transition-colors"
                  >
                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      <Settings size={17} />
                    </span>
                    <span className="flex-1 truncate leading-none">Settings</span>
                  </button>
                </nav>

                <div className="mx-3 border-t border-line" />

                <div className="px-6 pt-4 pb-2 flex items-center justify-between shrink-0">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-ink-faint">Playlists</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (isMobile) setIsSidebarOpen(false);
                      openCreatePlaylistModal();
                    }}
                    aria-label="Create playlist"
                    title="New playlist"
                    className="w-6 h-6 rounded-md flex items-center justify-center text-ink-faint hover:text-ink hover:bg-white/[0.08] transition-colors"
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3 pb-4 space-y-0.5">
                  {playlists.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-ink-faint">No playlists yet</p>
                  ) : (
                    playlists.map((pl) => {
                      const active = !isSearchOpen && viewingSection === 'playlist' && selectedPlaylist?.name === pl.name;
                      return (
                        <button
                          key={pl.name}
                          type="button"
                          onClick={() => {
                            viewPlaylist(pl);
                            if (isMobile) setIsSidebarOpen(false);
                          }}
                          className={`w-full h-10 flex items-center gap-2.5 px-2.5 rounded-lg text-left text-[13px] transition-colors ${
                            active ? 'bg-accent/15 text-ink font-medium' : 'text-ink-muted hover:text-ink hover:bg-white/[0.04]'
                          }`}
                        >
                          <PlaylistCover
                            name={pl.name}
                            songs={pl.songs}
                            coverUrl={pl.coverUrl}
                            className="w-6 h-6"
                            rounded="rounded-md"
                            iconSize={12}
                          />
                          <span className="truncate flex-1 leading-none">{pl.name}</span>
                          <span className="text-[11px] text-ink-faint tabular-nums shrink-0">{pl.songs.length}</span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>

        {/* Center Stage */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-canvas">
          {/* Scrollable Main View */}
          <main
            className="flex-1 min-h-0 overflow-y-auto custom-scrollbar"
            onClick={() => showSuggestions && setShowSuggestions(false)}
          >
            <div className={`max-w-[1180px] mx-auto px-4 lg:px-8 pt-6 ${isMobile ? 'pb-40' : 'pb-16'}`}>
              {/* SEARCH RESULTS */}
              {isSearchOpen ? (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-4">
                    <div className="min-w-0">
                      <p className="text-xs text-ink-muted">Search results</p>
                      <h1 className="text-2xl sm:text-3xl font-display font-bold text-ink truncate">
                        {searchQuery}
                      </h1>
                    </div>
                    <div className="inline-flex items-center gap-1 p-1 bg-surface rounded-lg border border-line self-start sm:self-auto overflow-x-auto no-scrollbar">
                      {(['songs', 'artists', 'albums', 'playlists'] as const).map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setActiveSearchTab(t)}
                          className={`px-3.5 py-1.5 rounded-md text-xs font-medium capitalize whitespace-nowrap transition-colors ${
                            activeSearchTab === t ? 'bg-white/10 text-ink' : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>

                  {isSearching ? (
                    <div className="space-y-2">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="h-16 rounded-xl bg-surface/60 animate-pulse" />
                      ))}
                    </div>
                  ) : activeSearchTab === 'songs' ? (
                    <div className="space-y-4">
                      {renderSortAndFilterBar('Filter search results...')}
                      {filterAndSortSongs(searchResults.songs).length > 0 ? (
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-6">
                          {filterAndSortSongs(searchResults.songs).map((song, i) => (
                            <TrackRow
                              key={`${song.id}-${i}`}
                              song={song}
                              compact={settings.compactRows}
                              isActive={currentSong?.id === song.id}
                              isPlaying={isPlaying}
                              isLiked={likedSongIds.has(song.id)}
                              isMobile={isMobile}
                              onPlay={(s) =>
                                currentSong?.id === s.id ? togglePlay() : playSong(s, searchResults.songs)
                              }
                              onToggleLike={toggleLikeSong}
                              onAddToPlaylist={openAddToPlaylistPicker}
                              onViewArtist={viewArtist}
                              onOpenLyrics={openLyricsFor}
                            />
                          ))}
                        </div>
                      ) : (
                        <p className="py-16 text-center text-sm text-ink-muted">No matching songs found.</p>
                      )}
                    </div>
                  ) : activeSearchTab === 'artists' ? (
                    searchResults.artists.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-6">
                        {searchResults.artists.map((a, i) => (
                          <button
                            key={`${a.id}-${i}`}
                            type="button"
                            onClick={() => viewArtist(a.uploaderName)}
                            className="group flex flex-col items-center gap-3 text-center"
                          >
                            <Artwork
                              src={a.thumbnail}
                              alt={cleanArtistName(a.uploaderName)}
                              className="w-28 h-28 sm:w-32 sm:h-32 group-hover:scale-[1.03] transition-transform"
                              rounded="rounded-full"
                              iconSize={28}
                            />
                            <span className="text-sm font-medium text-ink truncate max-w-full">
                              {cleanArtistName(a.uploaderName)}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="py-16 text-center text-sm text-ink-muted">No artists found.</p>
                    )
                  ) : activeSearchTab === 'albums' ? (
                    searchResults.albums.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                        {searchResults.albums.map((alb, i) => (
                          <button
                            key={`${alb.id}-${i}`}
                            type="button"
                            onClick={() => openYouTubePlaylist(alb.id, alb.title)}
                            className="group text-left space-y-2.5"
                          >
                            <Artwork
                              src={alb.thumbnail}
                              alt={alb.title}
                              className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                              rounded="rounded-xl"
                              iconSize={30}
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-ink truncate">{alb.title}</p>
                              <p className="text-xs text-ink-muted truncate">
                                {alb.uploaderName}
                                {alb.duration ? ` · ${alb.duration}` : ''}
                              </p>
                            </div>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="py-16 text-center text-sm text-ink-muted">No albums found for this search.</p>
                    )
                  ) : searchResults.playlists.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                      {searchResults.playlists.map((pl: any, i) => (
                        <button
                          key={`${pl.id}-${i}`}
                          type="button"
                          onClick={() =>
                            pl.type === 'public_playlist'
                              ? viewPlaylist({ name: pl.title, songs: pl.songs || [], coverUrl: pl.coverUrl })
                              : openYouTubePlaylist(pl.id, pl.title)
                          }
                          className="group text-left space-y-2.5"
                        >
                          {pl.type === 'public_playlist' ? (
                            <PlaylistCover
                              name={pl.title}
                              songs={pl.songs || []}
                              coverUrl={pl.coverUrl}
                              className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                              rounded="rounded-xl"
                              iconSize={28}
                            />
                          ) : (
                            <Artwork
                              src={pl.thumbnail}
                              alt={pl.title}
                              className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                              rounded="rounded-xl"
                              iconSize={28}
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink truncate">{pl.title}</p>
                            <p className="text-xs text-ink-muted truncate">
                              {pl.type === 'public_playlist'
                                ? `By ${pl.username || 'Listener'} · ${(pl.songs || []).length} songs`
                                : pl.uploaderName || 'Playlist'}
                            </p>
                          </div>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="py-16 text-center text-sm text-ink-muted">
                      No playlists found. Try searching a playlist name or a creator's username.
                    </p>
                  )}
                </div>
              ) : viewingSection === 'home' ? (
                /* HOME VIEW */
                <div className="space-y-10">
                  {/* Editorial Featured Spotlight */}
                  {featuredSong && (
                    <section className="relative rounded-2xl bg-surface overflow-hidden border border-line">
                      {featuredSong.thumbnail && (
                        <div
                          className="absolute inset-0 bg-cover bg-center opacity-20 blur-3xl scale-125 pointer-events-none"
                          style={{ backgroundImage: `url(${featuredSong.thumbnail})` }}
                        />
                      )}
                      <div className="relative z-10 flex flex-col sm:flex-row items-start sm:items-center gap-6 p-6 sm:p-8">
                        <Artwork
                          src={featuredSong.thumbnail}
                          videoId={featuredSong.id}
                          alt={formatSongDisplay(featuredSong).title}
                          className="w-36 h-36 sm:w-44 sm:h-44 shadow-2xl shrink-0"
                          rounded="rounded-xl"
                          iconSize={40}
                        />
                        <div className="flex-1 min-w-0 space-y-2.5">
                          <p className="text-xs font-medium text-accent">Now featured</p>
                          <button
                            type="button"
                            onClick={() => openLyricsFor(featuredSong)}
                            className="text-2xl sm:text-4xl font-display font-bold tracking-tight text-ink hover:text-accent leading-tight line-clamp-2 text-left transition-colors"
                          >
                            {formatSongDisplay(featuredSong).title}
                          </button>
                          <button
                            type="button"
                            onClick={() => viewArtist(formatSongDisplay(featuredSong).artist)}
                            className="text-sm text-ink-muted hover:text-ink hover:underline underline-offset-2 truncate block max-w-full text-left"
                          >
                            {formatSongDisplay(featuredSong).artist}
                            {featuredSong.duration ? ` · ${featuredSong.duration}` : ''}
                          </button>
                          <div className="flex flex-wrap items-center gap-2.5 pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                currentSong?.id === featuredSong.id
                                  ? togglePlay()
                                  : playSong(featuredSong, discoverySongs)
                              }
                              className="h-10 px-6 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap"
                            >
                              {currentSong?.id === featuredSong.id && isPlaying ? (
                                <>
                                  <Pause size={15} className="fill-white" />
                                  Pause
                                </>
                              ) : (
                                <>
                                  <Play size={15} className="fill-white" />
                                  Play
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleLikeSong(featuredSong)}
                              aria-label="Like featured song"
                              className={`w-10 h-10 rounded-full border border-line bg-canvas/40 hover:bg-white/10 flex items-center justify-center transition-colors ${
                                likedSongIds.has(featuredSong.id) ? 'text-accent' : 'text-ink'
                              }`}
                            >
                              <Heart size={16} className={likedSongIds.has(featuredSong.id) ? 'fill-accent' : ''} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openLyricsFor(featuredSong)}
                              aria-label="View lyrics and similar songs"
                              className="h-10 px-4 rounded-full border border-line bg-canvas/40 hover:bg-white/10 text-sm font-medium text-ink flex items-center gap-1.5 transition-colors whitespace-nowrap"
                            >
                              <AlignLeft size={15} />
                              <span>Lyrics & similar</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </section>
                  )}

                  {/* Recently Played horizontal rail (FIXED play/pause toggle + clickable title & artist!) */}
                  {recentlyPlayed.length > 0 && (
                    <section className="space-y-4">
                      <h2 className="text-xl font-display font-semibold text-ink">Jump back in</h2>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                        {recentlyPlayed.slice(0, 6).map((song) => {
                          const d = formatSongDisplay(song);
                          const active = currentSong?.id === song.id;
                          return (
                            <div key={song.id} className="group space-y-2 min-w-0">
                              <div className="relative aspect-square w-full">
                                <button
                                  type="button"
                                  onClick={() => (active ? togglePlay() : playSong(song, recentlyPlayed))}
                                  aria-label={active && isPlaying ? `Pause ${d.title}` : `Play ${d.title}`}
                                  className="w-full h-full block rounded-xl overflow-hidden text-left"
                                >
                                  <Artwork
                                    src={song.thumbnail}
                                    videoId={song.id}
                                    alt={d.title}
                                    className="w-full h-full"
                                    rounded="rounded-xl"
                                    iconSize={26}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (active) togglePlay();
                                    else playSong(song, recentlyPlayed);
                                  }}
                                  aria-label={active && isPlaying ? `Pause ${d.title}` : `Play ${d.title}`}
                                  className={`absolute right-2 bottom-2 w-9 h-9 rounded-full bg-accent hover:bg-accent-hover text-white flex items-center justify-center shadow-lg transition-all ${
                                    active && isPlaying
                                      ? 'opacity-100 translate-y-0'
                                      : 'opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0'
                                  }`}
                                >
                                  {active && isPlaying ? (
                                    <Pause size={15} className="fill-white" />
                                  ) : (
                                    <Play size={15} className="fill-white translate-x-[1px]" />
                                  )}
                                </button>
                              </div>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openLyricsFor(song)}
                                  title="Open lyrics & similar songs"
                                  className={`text-[13px] font-medium truncate max-w-full block text-left hover:underline underline-offset-2 ${
                                    active ? 'text-accent' : 'text-ink'
                                  }`}
                                >
                                  {d.title}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => viewArtist(d.artist)}
                                  className="text-[12px] text-ink-muted hover:text-ink hover:underline underline-offset-2 truncate max-w-full block text-left"
                                >
                                  {d.artist}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Built-in Featured Playlists (25 songs each) */}
                  {curatedPlaylists.length > 0 && (
                    <section className="space-y-4">
                      <div className="flex items-end justify-between gap-3">
                        <div>
                          <h2 className="text-xl font-display font-semibold text-ink">Featured playlists</h2>
                          <p className="text-xs text-ink-faint">Hand-built mixes with 25 songs each</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigate('users')}
                          className="text-xs font-medium text-accent hover:text-accent-hover inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Users size={13} />
                          Browse users
                        </button>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        {curatedPlaylists.map((pl) => {
                          const isBusy = loadingCuratedSlug === pl.slug;
                          return (
                            <button
                              key={pl.slug}
                              type="button"
                              disabled={Boolean(loadingCuratedSlug)}
                              onClick={() => openCuratedPlaylist(pl)}
                              className="group text-left space-y-2 min-w-0 disabled:opacity-75"
                            >
                              <div
                                style={{ background: pl.gradient }}
                                className="relative w-full aspect-square rounded-2xl overflow-hidden shadow-lg p-3.5 flex flex-col justify-between transition-transform group-hover:scale-[1.02]"
                              >
                                <div className="flex items-center justify-between">
                                  <Disc3 size={18} className="text-white/80 drop-shadow" />
                                  <span className="text-[10.5px] font-semibold uppercase tracking-wide text-white/90 bg-black/30 px-2 py-0.5 rounded-full backdrop-blur-sm tabular-nums">
                                    {pl.songCount} songs
                                  </span>
                                </div>
                                <div className="flex items-end justify-between gap-2">
                                  <span className="font-display font-bold text-base sm:text-lg leading-tight text-white drop-shadow line-clamp-2">
                                    {pl.title}
                                  </span>
                                  <span className="w-9 h-9 rounded-full bg-black/45 backdrop-blur-sm text-white flex items-center justify-center shrink-0 opacity-90 group-hover:opacity-100 group-hover:bg-accent transition-all">
                                    {isBusy ? (
                                      <Loader2 size={15} className="animate-spin" />
                                    ) : (
                                      <Play size={15} className="fill-white translate-x-[1px]" />
                                    )}
                                  </span>
                                </div>
                              </div>
                              <p className="text-xs text-ink-muted line-clamp-1">{pl.subtitle}</p>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Diverse Personalized Recommendations */}
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-xl font-display font-semibold text-ink">Recommended for you</h2>
                        <p className="text-xs text-ink-faint">
                          {topLearnedArtists.length > 0
                            ? `Learned from your listening · ${topLearnedArtists.slice(0, 3).map((a) => a.artist).join(', ')}`
                            : tasteProfile.artists.length > 0
                              ? `Mixed from artists like ${tasteProfile.artists.slice(0, 3).map((a) => a.name).join(', ')}`
                              : 'Diverse picks matched to your listening'}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsTasteEditing(true);
                            setIsTasteModalOpen(true);
                          }}
                          className="h-8 px-3 rounded-lg bg-surface hover:bg-surface-hover border border-line text-[11.5px] font-medium text-ink-muted hover:text-ink inline-flex items-center gap-1.5"
                        >
                          <Sparkles size={12} className="text-accent" />
                          Tune taste
                        </button>
                        <button
                          type="button"
                          onClick={() => setRecsRefreshTick((t) => t + 1)}
                          aria-label="Refresh recommendations"
                          className="h-8 w-8 rounded-lg bg-surface hover:bg-surface-hover border border-line text-ink-muted hover:text-ink flex items-center justify-center"
                        >
                          <RefreshCw size={13} className={isRecsLoading ? 'animate-spin' : ''} />
                        </button>
                      </div>
                    </div>

                    {isRecsLoading ? (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8 gap-y-2">
                        {Array.from({ length: 6 }).map((_, i) => (
                          <div key={i} className="h-16 rounded-xl bg-surface/60 animate-pulse" />
                        ))}
                      </div>
                    ) : recommendations.length > 0 ? (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
                        {recommendations.map((song, i) => (
                          <TrackRow
                            key={`rec-${song.id}-${i}`}
                            song={song}
                            compact={settings.compactRows}
                            isActive={currentSong?.id === song.id}
                            isPlaying={isPlaying}
                            isLiked={likedSongIds.has(song.id)}
                            isMobile={isMobile}
                            onPlay={(s) =>
                              currentSong?.id === s.id ? togglePlay() : playSong(s, recommendations)
                            }
                            onToggleLike={toggleLikeSong}
                            onAddToPlaylist={openAddToPlaylistPicker}
                            onViewArtist={viewArtist}
                            onOpenLyrics={openLyricsFor}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="py-8 text-sm text-ink-muted">Pick a few favorite artists to unlock personalized recommendations.</p>
                    )}
                  </section>

                  {/* Explore by Genre / Community */}
                  <section className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <h2 className="text-xl font-display font-semibold text-ink">Explore songs</h2>
                      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                        {DISCOVERY_CATEGORIES.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => setDiscoveryCategory(cat.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                              discoveryCategory === cat.id
                                ? 'bg-white/12 text-ink'
                                : 'text-ink-muted hover:text-ink hover:bg-white/[0.04]'
                            }`}
                          >
                            {cat.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {discoveryCategory === 'Community' ? (
                      <div className="space-y-4">
                        <div className="relative max-w-sm">
                          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint pointer-events-none" />
                          <input
                            type="text"
                            value={communityFilter}
                            onChange={(e) => setCommunityFilter(e.target.value)}
                            placeholder="Search playlists by title or creator name..."
                            className="w-full h-9 pl-8 pr-3 rounded-lg bg-surface border border-line focus:border-accent text-xs text-ink placeholder:text-ink-faint focus:outline-none"
                          />
                        </div>
                        {filteredCommunityPlaylists.length > 0 ? (
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                            {filteredCommunityPlaylists.map((pl) => (
                              <button
                                key={pl.id}
                                type="button"
                                onClick={() => viewPlaylist({ name: pl.title, songs: pl.songs || [], coverUrl: pl.coverUrl })}
                                className="group text-left space-y-2.5"
                              >
                                <PlaylistCover
                                  name={pl.title}
                                  songs={pl.songs || []}
                                  coverUrl={pl.coverUrl}
                                  className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                                  rounded="rounded-xl"
                                  iconSize={28}
                                />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-ink truncate">{pl.title}</p>
                                  <p className="text-xs text-ink-muted truncate">
                                    By {pl.username || 'Listener'} · {(pl.songs || []).length} songs
                                  </p>
                                </div>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="py-10 text-sm text-ink-muted">No matching community playlists found.</p>
                        )}
                      </div>
                    ) : isDiscoveryLoading ? (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8 gap-y-2">
                        {Array.from({ length: 6 }).map((_, i) => (
                          <div key={i} className="h-16 rounded-xl bg-surface/60 animate-pulse" />
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8">
                        {discoverySongs.map((song, i) => (
                          <TrackRow
                            key={`disc-${song.id}-${i}`}
                            song={song}
                            index={i}
                            showIndex
                            compact={settings.compactRows}
                            isActive={currentSong?.id === song.id}
                            isPlaying={isPlaying}
                            isLiked={likedSongIds.has(song.id)}
                            isMobile={isMobile}
                            onPlay={(s) =>
                              currentSong?.id === s.id ? togglePlay() : playSong(s, discoverySongs)
                            }
                            onToggleLike={toggleLikeSong}
                            onAddToPlaylist={openAddToPlaylistPicker}
                            onViewArtist={viewArtist}
                            onOpenLyrics={openLyricsFor}
                          />
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              ) : viewingSection === 'library' ? (
                /* LIBRARY VIEW — Import button intentionally removed! */
                <div className="space-y-8">
                  <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-5">
                    <div>
                      <h1 className="text-3xl font-display font-bold text-ink">Library</h1>
                      <p className="text-xs text-ink-muted mt-1 tabular-nums">
                        {playlists.length} playlists · {likedSongs.length} liked songs
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsStatsOpen(true)}
                        className="h-9 px-3.5 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <BarChart3 size={14} className="text-accent" />
                        Stats
                      </button>
                      <button
                        type="button"
                        onClick={openCreatePlaylistModal}
                        className="h-9 px-4 rounded-lg bg-accent hover:bg-accent-hover text-xs font-medium text-white flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      >
                        <Plus size={14} />
                        New playlist
                      </button>
                    </div>
                  </div>

                  {!user && (
                    <div className="p-5 rounded-2xl bg-surface border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-semibold text-ink">Sign in to save your library</p>
                        <p className="text-xs text-ink-muted mt-0.5">
                          Connect Google or any email to like songs, create playlists, and sync across devices.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthNotice('');
                          setAuthError('');
                          setIsAuthModalOpen(true);
                        }}
                        className="h-9 px-5 rounded-full bg-accent hover:bg-accent-hover text-white text-xs font-medium whitespace-nowrap self-start sm:self-auto"
                      >
                        Sign in
                      </button>
                    </div>
                  )}

                  {/* Liked Songs summary card */}
                  <button
                    type="button"
                    onClick={() => navigate('liked')}
                    className="w-full flex items-center justify-between gap-4 p-5 rounded-2xl bg-surface hover:bg-surface-hover border border-line transition-colors text-left"
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-14 h-14 rounded-xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                        <Heart size={24} className="fill-accent" />
                      </div>
                      <div className="min-w-0">
                        <p className="text-lg font-display font-semibold text-ink">Liked Songs</p>
                        <p className="text-xs text-ink-muted tabular-nums">{likedSongs.length} saved tracks</p>
                      </div>
                    </div>
                    <ChevronRight size={18} className="text-ink-faint shrink-0" />
                  </button>

                  {/* User Playlists */}
                  <section className="space-y-4">
                    <h2 className="text-lg font-display font-semibold text-ink">Your playlists</h2>
                    {playlists.length === 0 ? (
                      <p className="text-sm text-ink-muted py-6">Create a playlist to organize your favorite songs.</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                        {playlists.map((pl) => {
                          const isPub = isPlaylistPublic(pl);
                          return (
                            <button
                              key={pl.name}
                              type="button"
                              onClick={() => viewPlaylist(pl)}
                              className="group text-left space-y-2.5 min-w-0"
                            >
                              <PlaylistCover
                                name={pl.name}
                                songs={pl.songs}
                                coverUrl={pl.coverUrl}
                                className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                                rounded="rounded-xl"
                                iconSize={30}
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-ink truncate">{pl.name}</p>
                                <p className="text-xs text-ink-muted tabular-nums inline-flex items-center gap-1.5">
                                  {isPub ? (
                                    <Globe size={11} className="text-accent shrink-0" />
                                  ) : (
                                    <Lock size={11} className="text-ink-faint shrink-0" />
                                  )}
                                  <span>{pl.songs.length} songs</span>
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* Built-in Curated Playlists in Library */}
                  {curatedPlaylists.length > 0 && (
                    <section className="space-y-4">
                      <div>
                        <h2 className="text-lg font-display font-semibold text-ink">Made for Tune Trail</h2>
                        <p className="text-xs text-ink-faint">Ready-to-play 25-song playlists</p>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                        {curatedPlaylists.map((pl) => {
                          const isBusy = loadingCuratedSlug === pl.slug;
                          return (
                            <button
                              key={`lib-curated-${pl.slug}`}
                              type="button"
                              disabled={Boolean(loadingCuratedSlug)}
                              onClick={() => openCuratedPlaylist(pl)}
                              className="group text-left space-y-2 min-w-0 disabled:opacity-75"
                            >
                              <div
                                style={{ background: pl.gradient }}
                                className="relative w-full aspect-square rounded-xl overflow-hidden shadow-lg p-3.5 flex flex-col justify-between transition-transform group-hover:scale-[1.02]"
                              >
                                <span className="self-end text-[10.5px] font-semibold text-white/90 bg-black/30 px-2 py-0.5 rounded-full tabular-nums">
                                  {pl.songCount} songs
                                </span>
                                <div className="flex items-end justify-between gap-2">
                                  <span className="font-display font-bold text-base leading-tight text-white drop-shadow line-clamp-2">
                                    {pl.title}
                                  </span>
                                  {isBusy && <Loader2 size={16} className="text-white animate-spin shrink-0" />}
                                </div>
                              </div>
                              <p className="text-xs text-ink-muted line-clamp-1">{pl.subtitle}</p>
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Favorite Artists */}
                  {favoriteArtists.length > 0 && (
                    <section className="space-y-4">
                      <h2 className="text-lg font-display font-semibold text-ink">Artists you follow</h2>
                      <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-5">
                        {favoriteArtists.map((a) => (
                          <button
                            key={a.name}
                            type="button"
                            onClick={() => viewArtist(a.name)}
                            className="flex flex-col items-center gap-2.5 text-center group"
                          >
                            <Artwork
                              src={a.thumbnail}
                              alt={a.name}
                              className="w-24 h-24 group-hover:scale-[1.03] transition-transform"
                              rounded="rounded-full"
                              iconSize={24}
                            />
                            <span className="text-xs font-medium text-ink truncate max-w-full">{a.name}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : viewingSection === 'users' ? (
                <UsersView
                  publicPlaylists={communityPlaylists}
                  currentUserId={user?.uid}
                  onOpenPlaylist={async (pl, meta) => {
                    const publicMeta = meta?.id ? { id: meta.id, userId: meta.userId, title: meta.title } : null;
                    if (meta?.chunkCount && meta.chunkCount > 0) {
                      const allSongs = await loadFullPublicPlaylistSongs(meta);
                      viewPlaylist({ ...pl, songs: allSongs }, publicMeta);
                    } else {
                      viewPlaylist(pl, publicMeta);
                    }
                  }}
                  onPlayPlaylist={(songs) => songs[0] && playSong(songs[0], songs)}
                  onDeletePublicPlaylist={deletePublicPlaylistEntry}
                  onRefresh={refreshCommunityPlaylists}
                />
              ) : viewingSection === 'liked' ? (
                /* LIKED SONGS */
                <div className="space-y-5">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-6">
                    <div className="flex items-center gap-5">
                      <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl bg-accent/15 text-accent flex items-center justify-center shrink-0">
                        <Heart size={34} className="fill-accent" />
                      </div>
                      <div>
                        <p className="text-xs text-ink-muted">Collection</p>
                        <h1 className="text-3xl sm:text-4xl font-display font-bold text-ink">Liked Songs</h1>
                        <p className="text-xs text-ink-muted mt-1 tabular-nums">{likedSongs.length} tracks</p>
                      </div>
                    </div>
                    {likedSongs.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => playSong(likedSongs[0], likedSongs)}
                          className="h-10 px-5 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap"
                        >
                          <Play size={15} className="fill-white" />
                          Play all
                        </button>
                        <button
                          type="button"
                          onClick={() => shufflePlay(likedSongs)}
                          className="h-10 px-4 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink text-sm font-medium flex items-center gap-2 whitespace-nowrap"
                        >
                          <Shuffle size={15} />
                          Shuffle
                        </button>
                        <button
                          type="button"
                          onClick={() => exportPlaylistCsv('Liked Songs', likedSongs)}
                          title="Export as CSV"
                          aria-label="Export liked songs as CSV"
                          className="h-10 w-10 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink-muted hover:text-ink flex items-center justify-center"
                        >
                          <Download size={15} />
                        </button>
                      </div>
                    )}
                  </div>

                  {likedSongs.length > 0 &&
                    renderSortAndFilterBar(
                      'Filter liked songs...',
                      <button
                        type="button"
                        onClick={() => setDuplicateCleanerTarget('liked')}
                        className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                          likedDuplicates.length > 0
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                            : 'bg-surface border-line text-ink-muted hover:text-ink'
                        }`}
                      >
                        <AlertTriangle size={13} />
                        Duplicates{likedDuplicates.length > 0 ? ` (${likedDuplicates.length})` : ''}
                      </button>
                    )}

                  {likedSongs.length === 0 ? (
                    <div className="py-20 text-center space-y-2 text-ink-muted">
                      <Music2 size={28} className="mx-auto text-ink-faint" />
                      <p className="text-sm text-ink">No liked songs yet</p>
                      <p className="text-xs text-ink-faint">Sign in and tap the heart on any song to save it here.</p>
                    </div>
                  ) : (
                    <div>
                      {isMobile && <p className="text-[11px] text-ink-faint mb-2 px-1">Swipe left on a song to remove</p>}
                      {(() => {
                        const filtered = filterAndSortSongs(likedSongs);
                        return (
                          <>
                            {filtered.slice(0, likedVisibleCount).map((song, i) => (
                              <TrackRow
                                key={`${song.id}-${i}`}
                                song={song}
                                index={i}
                                showIndex
                                compact={settings.compactRows}
                                isActive={currentSong?.id === song.id}
                                isPlaying={isPlaying}
                                isLiked
                                isMobile={isMobile}
                                onPlay={(s) =>
                                  currentSong?.id === s.id ? togglePlay() : playSong(s, filtered)
                                }
                                onToggleLike={toggleLikeSong}
                                onAddToPlaylist={openAddToPlaylistPicker}
                                onViewArtist={viewArtist}
                                onOpenLyrics={openLyricsFor}
                                onAddToQueue={addToQueue}
                                onRemove={() => removeFromPlaylist(song, 'Liked Songs')}
                                removeLabel="Remove from Liked"
                              />
                            ))}
                            {filtered.length > likedVisibleCount && (
                              <div className="flex items-center justify-center gap-2 pt-5">
                                <button
                                  type="button"
                                  onClick={() => setLikedVisibleCount((n) => n + 200)}
                                  className="px-4 py-2 rounded-full bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
                                >
                                  Show {Math.min(200, filtered.length - likedVisibleCount)} more ({filtered.length - likedVisibleCount} left)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setLikedVisibleCount(filtered.length)}
                                  className="px-4 py-2 rounded-full bg-canvas hover:bg-surface border border-line text-xs font-medium text-ink-muted hover:text-ink"
                                >
                                  Show all
                                </button>
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              ) : viewingSection === 'playlist' && selectedPlaylist ? (
                /* PLAYLIST VIEW + Bottom Recommended Songs to Add */
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 border-b border-line pb-6">
                    <div className="flex items-center gap-5 min-w-0">
                      <PlaylistCover
                        name={selectedPlaylist.name}
                        songs={selectedPlaylist.songs}
                        coverUrl={selectedPlaylist.coverUrl}
                        className="w-24 h-24 sm:w-32 sm:h-32 shrink-0"
                        rounded="rounded-2xl"
                        iconSize={36}
                        editable={
                          !(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                          playlists.some((p) => p.name === selectedPlaylist.name)
                        }
                        onEditClick={() => setIsCoverModalOpen(true)}
                      />
                      <div className="min-w-0">
                        <p className="text-xs text-ink-muted">
                          Playlist
                          {!(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                            playlists.some((p) => p.name === selectedPlaylist.name) && (
                              <> · {isPlaylistPublic(selectedPlaylist) ? 'Public' : 'Private'}</>
                            )}
                        </p>
                        <h1 className="text-2xl sm:text-4xl font-display font-bold text-ink truncate">
                          {selectedPlaylist.name}
                        </h1>
                        <p className="text-xs text-ink-muted mt-1 tabular-nums">{selectedPlaylist.songs.length} songs</p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {selectedPlaylist.songs.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => playSong(selectedPlaylist.songs[0], selectedPlaylist.songs)}
                            className="h-10 px-5 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap"
                          >
                            <Play size={15} className="fill-white" />
                            Play
                          </button>
                          <button
                            type="button"
                            onClick={() => shufflePlay(selectedPlaylist.songs)}
                            className="h-10 w-10 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink flex items-center justify-center"
                            aria-label="Shuffle playlist"
                            title="Shuffle"
                          >
                            <Shuffle size={15} />
                          </button>
                        </>
                      )}
                      {!playlists.some((p) => p.name.trim().toLowerCase() === selectedPlaylist.name.trim().toLowerCase()) && selectedPlaylist.songs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => createPlaylist(selectedPlaylist.name, selectedPlaylist.songs, selectedPlaylist.coverUrl)}
                          className="h-10 px-4 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <Plus size={15} className="text-accent" />
                          Save to Library
                        </button>
                      )}
                      {!playlists.some((p) => p.name.trim().toLowerCase() === selectedPlaylist.name.trim().toLowerCase()) &&
                        selectedPublicMeta?.id &&
                        user?.uid &&
                        selectedPublicMeta.userId === user.uid && (
                          <button
                            type="button"
                            onClick={() =>
                              deletePublicPlaylistEntry({
                                id: selectedPublicMeta.id,
                                userId: selectedPublicMeta.userId,
                                title: selectedPublicMeta.title || selectedPlaylist.name,
                              })
                            }
                            className="h-10 px-4 rounded-full bg-surface hover:bg-red-500/15 border border-line text-ink-muted hover:text-red-400 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Trash2 size={14} />
                            Remove from profile
                          </button>
                        )}
                      {!(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                        playlists.some((p) => p.name === selectedPlaylist.name) && (
                        <>
                          <button
                            type="button"
                            onClick={() => setIsCoverModalOpen(true)}
                            className="h-10 w-10 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink-muted hover:text-ink flex items-center justify-center"
                            aria-label="Edit playlist cover"
                            title="Customize cover"
                          >
                            <Camera size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRenameValue(selectedPlaylist.name);
                              setIsRenameOpen(true);
                            }}
                            className="h-10 w-10 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink-muted hover:text-ink flex items-center justify-center"
                            aria-label="Rename playlist"
                            title="Rename playlist"
                          >
                            <Pencil size={15} />
                          </button>
                          {selectedPlaylist.songs.length > 0 && (
                            <button
                              type="button"
                              onClick={() => exportPlaylistCsv(selectedPlaylist.name, selectedPlaylist.songs)}
                              className="h-10 w-10 rounded-full bg-surface hover:bg-surface-hover border border-line text-ink-muted hover:text-ink flex items-center justify-center"
                              aria-label="Export playlist as CSV"
                              title="Export as CSV"
                            >
                              <Download size={15} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => togglePlaylistPrivacy(selectedPlaylist)}
                            className={`h-10 px-3.5 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                              isPlaylistPublic(selectedPlaylist)
                                ? 'bg-accent/15 border-accent/40 text-accent hover:bg-accent/20'
                                : 'bg-surface hover:bg-surface-hover border-line text-ink-muted hover:text-ink'
                            }`}
                            aria-label={isPlaylistPublic(selectedPlaylist) ? 'Make playlist private' : 'Make playlist public'}
                            title={
                              isPlaylistPublic(selectedPlaylist)
                                ? 'Public — click to make private'
                                : 'Private — click to make public'
                            }
                          >
                            {isPlaylistPublic(selectedPlaylist) ? (
                              <>
                                <Globe size={14} />
                                Public
                              </>
                            ) : (
                              <>
                                <Lock size={14} />
                                Private
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => deletePlaylist(selectedPlaylist.name)}
                            className="h-10 w-10 rounded-full bg-surface hover:bg-red-500/15 border border-line text-ink-muted hover:text-red-400 flex items-center justify-center"
                            aria-label="Delete playlist"
                            title="Delete playlist"
                          >
                            <Trash2 size={15} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {selectedPlaylist.songs.length > 0 &&
                    renderSortAndFilterBar(
                      'Filter playlist...',
                      !(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                        playlists.some((p) => p.name === selectedPlaylist.name) ? (
                        <button
                          type="button"
                          onClick={() => setDuplicateCleanerTarget('playlist')}
                          className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                            selectedPlaylistDuplicates.length > 0
                              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                              : 'bg-surface border-line text-ink-muted hover:text-ink'
                          }`}
                        >
                          <AlertTriangle size={13} />
                          Duplicates{selectedPlaylistDuplicates.length > 0 ? ` (${selectedPlaylistDuplicates.length})` : ''}
                        </button>
                      ) : null
                    )}

                  {selectedPlaylist.songs.length === 0 ? (
                    <div className="py-10 text-center space-y-1 text-ink-muted">
                      <p className="text-sm font-medium text-ink">This playlist is empty</p>
                      <p className="text-xs">Pick from the recommended songs below to start building it.</p>
                    </div>
                  ) : (
                    <div>
                      {isMobile &&
                        !(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                        playlists.some((p) => p.name === selectedPlaylist.name) && (
                        <p className="text-[11px] text-ink-faint mb-2 px-1">Swipe left on a song to remove</p>
                      )}
                      {(() => {
                        const isOwned =
                          !(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                          playlists.some((p) => p.name === selectedPlaylist.name);
                        const filtered = filterAndSortSongs(selectedPlaylist.songs);
                        return (
                          <>
                            {filtered.slice(0, playlistVisibleCount).map((song, i) => (
                              <TrackRow
                                key={`${song.id}-${i}`}
                                song={song}
                                index={i}
                                showIndex
                                compact={settings.compactRows}
                                isActive={currentSong?.id === song.id}
                                isPlaying={isPlaying}
                                isLiked={likedSongIds.has(song.id)}
                                isMobile={isMobile}
                                onPlay={(s) =>
                                  currentSong?.id === s.id ? togglePlay() : playSong(s, filtered)
                                }
                                onToggleLike={toggleLikeSong}
                                onAddToPlaylist={openAddToPlaylistPicker}
                                onViewArtist={viewArtist}
                                onOpenLyrics={openLyricsFor}
                                onAddToQueue={addToQueue}
                                onRemove={isOwned ? () => removeFromPlaylist(song, selectedPlaylist.name) : undefined}
                                removeLabel="Remove from playlist"
                              />
                            ))}
                            {filtered.length > playlistVisibleCount && (
                              <div className="flex items-center justify-center gap-2 pt-5">
                                <button
                                  type="button"
                                  onClick={() => setPlaylistVisibleCount((n) => n + 200)}
                                  className="px-4 py-2 rounded-full bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
                                >
                                  Show {Math.min(200, filtered.length - playlistVisibleCount)} more ({filtered.length - playlistVisibleCount} left)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPlaylistVisibleCount(filtered.length)}
                                  className="px-4 py-2 rounded-full bg-canvas hover:bg-surface border border-line text-xs font-medium text-ink-muted hover:text-ink"
                                >
                                  Show all
                                </button>
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {/* Bottom Recommended Songs to Add (when scrolling all the way down in an owned playlist) */}
                  {!(selectedPublicMeta && (!user || selectedPublicMeta.userId !== user.uid)) &&
                    playlists.some((p) => p.name === selectedPlaylist.name) && (
                    <section className="pt-8 mt-6 border-t border-line space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h2 className="text-lg font-display font-semibold text-ink">Recommended to add</h2>
                          <p className="text-xs text-ink-faint">Based on the vibe of this playlist and your taste</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => loadPlaylistRecommendations(selectedPlaylist)}
                          className="h-8 px-3 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink-muted hover:text-ink inline-flex items-center gap-1.5"
                        >
                          <RefreshCw size={12} className={isPlaylistRecsLoading ? 'animate-spin' : ''} />
                          Refresh
                        </button>
                      </div>

                      {isPlaylistRecsLoading ? (
                        <div className="space-y-2">
                          {Array.from({ length: 4 }).map((_, i) => (
                            <div key={i} className="h-14 rounded-xl bg-surface/60 animate-pulse" />
                          ))}
                        </div>
                      ) : playlistRecs.length > 0 ? (
                        <div className="divide-y divide-white/[0.04]">
                          {playlistRecs.map((rec) => {
                            const info = formatSongDisplay(rec);
                            return (
                              <div key={rec.id} className="flex items-center gap-3.5 py-2.5 px-2 rounded-xl hover:bg-white/[0.04] transition-colors">
                                <button
                                  type="button"
                                  onClick={() => playSong(rec, playlistRecs)}
                                  className="relative w-11 h-11 shrink-0"
                                >
                                  <Artwork src={rec.thumbnail} videoId={rec.id} alt={info.title} className="w-11 h-11" rounded="rounded-lg" />
                                </button>
                                <div className="flex-1 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => openLyricsFor(rec)}
                                    className="text-sm font-medium text-ink hover:underline underline-offset-2 truncate block max-w-full text-left"
                                  >
                                    {info.title}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => viewArtist(info.artist)}
                                    className="text-xs text-ink-muted hover:text-ink truncate block max-w-full text-left"
                                  >
                                    {info.artist}
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => addSongToPlaylist(rec, selectedPlaylist.name)}
                                  className="h-8 px-3.5 rounded-full border border-line bg-surface hover:bg-accent hover:border-accent hover:text-white text-xs font-medium text-ink transition-colors inline-flex items-center gap-1 shrink-0"
                                >
                                  <Plus size={13} />
                                  Add
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </section>
                  )}
                </div>
              ) : viewingSection === 'artist' && selectedArtist ? (
                /* ARTIST VIEW (Songs + Albums) */
                <div className="space-y-8">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 border-b border-line pb-6">
                    <div className="flex items-center gap-5 min-w-0">
                      <Artwork
                        src={artistAvatar || artistSongs[0]?.thumbnail}
                        alt={selectedArtist}
                        className="w-24 h-24 sm:w-28 sm:h-28 shrink-0"
                        rounded="rounded-full"
                        iconSize={34}
                      />
                      <div className="min-w-0">
                        <p className="text-xs text-ink-muted">Artist</p>
                        <h1 className="text-2xl sm:text-4xl font-display font-bold text-ink truncate">
                          {selectedArtist}
                        </h1>
                        <p className="text-xs text-ink-muted mt-1 tabular-nums">
                          {artistSongs.length} songs{artistAlbums.length ? ` · ${artistAlbums.length} albums` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {artistSongs.length > 0 && (
                        <button
                          type="button"
                          onClick={() => playSong(artistSongs[0], artistSongs)}
                          className="h-10 px-5 rounded-full bg-accent hover:bg-accent-hover text-white text-sm font-medium flex items-center gap-2 whitespace-nowrap"
                        >
                          <Play size={15} className="fill-white" />
                          Play
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleFavoriteArtist(selectedArtist, artistAvatar || artistSongs[0]?.thumbnail)}
                        className={`h-10 px-4 rounded-full border text-sm font-medium whitespace-nowrap transition-colors ${
                          favoriteArtists.some((a) => a.name === selectedArtist)
                            ? 'bg-white/10 border-white/20 text-ink'
                            : 'bg-surface border-line text-ink-muted hover:text-ink'
                        }`}
                      >
                        {favoriteArtists.some((a) => a.name === selectedArtist) ? 'Following' : 'Follow'}
                      </button>
                    </div>
                  </div>

                  {isArtistLoading ? (
                    <div className="space-y-2">
                      {Array.from({ length: 6 }).map((_, i) => (
                        <div key={i} className="h-16 rounded-xl bg-surface/60 animate-pulse" />
                      ))}
                    </div>
                  ) : (
                    <>
                      <section className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <h2 className="text-lg font-display font-semibold text-ink">Songs</h2>
                          {artistSongs.length > 0 && renderSortAndFilterBar('Filter artist songs...')}
                        </div>
                        {artistSongs.length === 0 ? (
                          <p className="py-12 text-center text-sm text-ink-muted">No songs found for this artist.</p>
                        ) : (
                          <div>
                            {filterAndSortSongs(artistSongs).map((song, i) => (
                              <TrackRow
                                key={`${song.id}-${i}`}
                                song={song}
                                index={i}
                                showIndex
                                compact={settings.compactRows}
                                isActive={currentSong?.id === song.id}
                                isPlaying={isPlaying}
                                isLiked={likedSongIds.has(song.id)}
                                isMobile={isMobile}
                                onPlay={(s) =>
                                  currentSong?.id === s.id ? togglePlay() : playSong(s, artistSongs)
                                }
                                onToggleLike={toggleLikeSong}
                                onAddToPlaylist={openAddToPlaylistPicker}
                                onViewArtist={viewArtist}
                                onOpenLyrics={openLyricsFor}
                              />
                            ))}
                          </div>
                        )}
                      </section>

                      {artistAlbums.length > 0 && (
                        <section className="space-y-4 pt-4 border-t border-line">
                          <h2 className="text-lg font-display font-semibold text-ink">Albums</h2>
                          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-5">
                            {artistAlbums.map((alb) => (
                              <button
                                key={alb.id}
                                type="button"
                                onClick={() => openYouTubePlaylist(alb.id, alb.title)}
                                className="group text-left space-y-2.5"
                              >
                                <Artwork
                                  src={alb.thumbnail}
                                  alt={alb.title}
                                  className="w-full aspect-square group-hover:scale-[1.02] transition-transform"
                                  rounded="rounded-xl"
                                  iconSize={28}
                                />
                                <div className="min-w-0">
                                  <p className="text-sm font-medium text-ink truncate">{alb.title}</p>
                                  <p className="text-xs text-ink-muted truncate">{alb.duration || 'Album'}</p>
                                </div>
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                    </>
                  )}
                </div>
              ) : viewingSection === 'song' && selectedSong ? (
                <SongDetailView
                  song={selectedSong}
                  isCurrent={currentSong?.id === selectedSong.id}
                  isPlaying={isPlaying}
                  currentTime={currentTime}
                  isLiked={likedSongIds.has(selectedSong.id)}
                  likedSongIds={likedSongIds}
                  preferFullLyrics={settings.preferFullLyrics}
                  onBack={() => setViewingSection(lastNonSongSectionRef.current || 'home')}
                  onTogglePlay={(s) => (currentSong?.id === s.id ? togglePlay() : playSong(s))}
                  onOpenSong={(s, ctx) => openLyricsFor(s, ctx)}
                  onSeek={seekTo}
                  onToggleLike={toggleLikeSong}
                  onAddToPlaylist={openAddToPlaylistPicker}
                  onAddToQueue={addToQueue}
                  onViewArtist={viewArtist}
                />
              ) : null}
            </div>
          </main>
        </div>

        {/* Desktop Right Panel: Full/Synced Lyrics & Songs Like This, or Queue */}
        {!isMobile && rightPanel && (
          <aside className="w-[350px] xl:w-[390px] shrink-0 bg-sidebar border-l border-line flex flex-col overflow-hidden">
            {rightPanel === 'lyrics' ? (
              <LyricsView
                song={currentSong}
                currentTime={currentTime}
                onSeek={seekTo}
                preferFullLyrics={settings.preferFullLyrics}
                likedSongIds={likedSongIds}
                onPlaySong={(s, ctx) => (currentSong?.id === s.id ? togglePlay() : playSong(s, ctx))}
                onToggleLike={toggleLikeSong}
                onAddToPlaylist={openAddToPlaylistPicker}
                onViewArtist={viewArtist}
                onToggleExpand={() => setIsLyricsExpanded(true)}
                onClose={() => setRightPanel(null)}
              />
            ) : (
              <div className="flex flex-col h-full min-h-0">
                <div className="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
                  <div>
                    <p className="text-xs font-medium text-ink-muted">Queue</p>
                    <p className="text-sm font-semibold text-ink tabular-nums">{playlist.length} tracks</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {playlist.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={saveQueueAsPlaylist}
                          title="Save queue as playlist"
                          aria-label="Save queue as playlist"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
                        >
                          <Save size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlaylist([])}
                          className="px-2 py-1 text-xs text-ink-muted hover:text-red-400"
                        >
                          Clear
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setRightPanel(null)}
                      aria-label="Close queue"
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink hover:bg-white/[0.06]"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2">
                  {playlist.length === 0 ? (
                    <p className="text-xs text-ink-faint text-center py-12">Your queue is empty.</p>
                  ) : (
                    playlist.map((song, i) => (
                      <TrackRow
                        key={`q-${song.id}-${i}`}
                        song={song}
                        compact
                        isActive={currentSong?.id === song.id}
                        isPlaying={isPlaying}
                        isLiked={likedSongIds.has(song.id)}
                        onPlay={(s) => (currentSong?.id === s.id ? togglePlay() : playSong(s))}
                        onToggleLike={toggleLikeSong}
                        onAddToPlaylist={openAddToPlaylistPicker}
                        onViewArtist={viewArtist}
                        onOpenLyrics={openLyricsFor}
                        onRemove={() => setPlaylist((prev) => prev.filter((_, idx) => idx !== i))}
                      />
                    ))
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Single Persistent YouTube Player (isolated DOM ref so React never hits insertBefore errors) */}
      <div
        className={
          isVideoExpanded
            ? `fixed z-[80] right-4 bg-black rounded-xl overflow-hidden shadow-2xl border border-line transition-all duration-200 ${
                isMobile ? 'bottom-[136px] w-[280px] h-[158px]' : 'bottom-[96px] w-[320px] h-[180px]'
              }`
            : `fixed z-[45] overflow-hidden rounded pointer-events-none ${
                isMobile
                  ? 'bottom-[126px] right-2 w-[2px] h-[2px] opacity-0'
                  : 'bottom-[26.5px] right-5 w-[48px] h-[27px] ring-1 ring-white/[0.08]'
              }`
        }
      >
        {isVideoExpanded && (
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsVideoExpanded(false)}
              aria-label="Minimize video"
              className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center backdrop-blur-sm"
            >
              <X size={14} />
            </button>
          </div>
        )}
        <div ref={playerHostRef} className="w-full h-full" />
      </div>

      {/* Bottom Player Bar */}
      {isMobile ? (
        <>
          {currentSong && currentDisplay && (
            <div
              onClick={() => setNowPlayingSheetTab('player')}
              className="fixed bottom-[64px] left-2 right-2 z-50 h-[58px] bg-surface/95 backdrop-blur-xl border border-line rounded-xl px-2.5 flex items-center gap-3 shadow-2xl cursor-pointer overflow-hidden"
            >
              <div className="absolute top-0 left-0 right-0 h-[2px] bg-white/[0.08]">
                <div className="h-full bg-accent transition-all" style={{ width: `${progressPct}%` }} />
              </div>
              <Artwork src={currentSong.thumbnail} videoId={currentSong.id} alt={currentDisplay.title} className="w-10 h-10" rounded="rounded-lg" />
              <div className="flex-1 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setNowPlayingSheetTab('lyrics');
                  }}
                  className="text-[13px] font-medium text-ink truncate block max-w-full text-left"
                >
                  {currentDisplay.title}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    viewArtist(currentDisplay.artist);
                  }}
                  className="text-[11.5px] text-ink-muted truncate block max-w-full text-left"
                >
                  {currentDisplay.artist}
                </button>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setNowPlayingSheetTab('lyrics');
                }}
                aria-label="Lyrics"
                className="w-9 h-9 rounded-full flex items-center justify-center text-ink-muted hover:text-ink"
              >
                <AlignLeft size={16} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlay();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-9 h-9 rounded-full bg-ink text-canvas flex items-center justify-center shrink-0"
              >
                {isPlaying ? <Pause size={16} className="fill-canvas" /> : <Play size={16} className="fill-canvas translate-x-[1px]" />}
              </button>
            </div>
          )}

          <nav className="fixed bottom-0 left-0 right-0 h-[64px] pb-safe bg-sidebar/95 backdrop-blur-xl border-t border-line grid grid-cols-5 items-center z-50">
            {([
              { id: 'home', label: 'Home', icon: Home, onClick: () => navigate('home'), active: !isSearchOpen && viewingSection === 'home' },
              {
                id: 'search',
                label: 'Search',
                icon: Search,
                onClick: () => {
                  setIsSearchOpen(true);
                  const input = document.querySelector<HTMLInputElement>('header input');
                  input?.focus();
                },
                active: isSearchOpen,
              },
              { id: 'library', label: 'Library', icon: Library, onClick: () => navigate('library'), active: !isSearchOpen && viewingSection === 'library' },
              { id: 'users', label: 'Users', icon: Users, onClick: () => navigate('users'), active: !isSearchOpen && viewingSection === 'users' },
              { id: 'liked', label: 'Liked', icon: Heart, onClick: () => navigate('liked'), active: !isSearchOpen && viewingSection === 'liked' },
            ] as const).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.onClick}
                  className={`flex flex-col items-center justify-center gap-1 h-full transition-colors ${
                    item.active ? 'text-accent' : 'text-ink-muted'
                  }`}
                >
                  <Icon size={20} />
                  <span className="text-[10.5px] font-medium">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </>
      ) : (
        /* Desktop Studio Transport Bar */
        <footer className="h-[80px] shrink-0 bg-sidebar border-t border-line px-5 flex items-center justify-between gap-6 z-40">
          <div className="w-[28%] min-w-[200px] flex items-center gap-3.5">
            {currentSong && currentDisplay ? (
              <>
                <button
                  type="button"
                  onClick={() => setRightPanel((p) => (p === 'lyrics' ? null : 'lyrics'))}
                  className="shrink-0"
                  title="Show lyrics & similar songs"
                >
                  <Artwork
                    src={currentSong.thumbnail}
                    videoId={currentSong.id}
                    alt={currentDisplay.title}
                    className="w-12 h-12"
                    rounded="rounded-lg"
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => openLyricsFor(currentSong)}
                    title="Open song page, lyrics & similar songs"
                    className="text-[13.5px] font-medium text-ink hover:underline underline-offset-2 truncate block max-w-full text-left"
                  >
                    {currentDisplay.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => viewArtist(currentDisplay.artist)}
                    className="text-[12px] text-ink-muted hover:text-ink hover:underline underline-offset-2 truncate block max-w-full text-left"
                  >
                    {currentDisplay.artist}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => toggleLikeSong(currentSong)}
                  aria-label={isCurrentLiked ? 'Remove from Liked' : 'Like song'}
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                    isCurrentLiked ? 'text-accent' : 'text-ink-faint hover:text-ink'
                  }`}
                >
                  <Heart size={16} className={isCurrentLiked ? 'fill-accent' : ''} />
                </button>
              </>
            ) : (
              <p className="text-xs text-ink-faint">Pick a song to start listening</p>
            )}
          </div>

          <div className="flex-1 max-w-[540px] flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setIsShuffle((v) => !v)}
                aria-label="Shuffle"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  isShuffle ? 'text-accent' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Shuffle size={15} />
              </button>
              <button
                type="button"
                onClick={prevSong}
                aria-label="Previous"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink transition-colors"
              >
                <SkipBack size={18} className="fill-current" />
              </button>
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="w-9 h-9 rounded-full bg-ink text-canvas flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
              >
                {isPlaying ? <Pause size={16} className="fill-canvas" /> : <Play size={16} className="fill-canvas translate-x-[1px]" />}
              </button>
              <button
                type="button"
                onClick={nextSong}
                aria-label="Next"
                className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink transition-colors"
              >
                <SkipForward size={18} className="fill-current" />
              </button>
              <button
                type="button"
                onClick={() => setIsRepeat((v) => !v)}
                aria-label="Repeat"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  isRepeat ? 'text-accent' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Repeat size={15} />
              </button>
            </div>
            <div className="w-full flex items-center gap-2.5">
              <span className="text-[11px] text-ink-faint tabular-nums w-9 text-right">{formatTime(safeCurrentTime)}</span>
              <input
                type="range"
                min={0}
                max={safeDuration > 0 ? safeDuration : 100}
                step={0.5}
                value={Math.min(safeCurrentTime, safeDuration > 0 ? safeDuration : 100)}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="Seek"
                className="studio-slider flex-1"
                style={{
                  background: `linear-gradient(to right, var(--color-accent) ${progressPct}%, rgba(255,255,255,0.14) ${progressPct}%)`,
                  height: '4px',
                  borderRadius: '9999px',
                }}
              />
              <span className="text-[11px] text-ink-faint tabular-nums w-9">{formatTime(safeDuration)}</span>
            </div>
          </div>

          <div className="w-[28%] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={cyclePlaybackRate}
              title="Playback speed"
              aria-label="Change playback speed"
              className={`h-8 px-2 rounded-lg text-[11px] font-semibold tabular-nums flex items-center justify-center transition-colors shrink-0 ${
                playbackRate !== 1 ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
              }`}
            >
              {playbackRate}×
            </button>
            <button
              type="button"
              onClick={() => {
                if (viewingSection === 'song') {
                  setViewingSection(lastNonSongSectionRef.current || 'home');
                } else if (currentSong) {
                  openLyricsFor(currentSong);
                }
              }}
              title="Song page, lyrics & similar songs"
              aria-label="Open song page and lyrics"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                viewingSection === 'song' ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
              }`}
            >
              <AlignLeft size={16} />
            </button>
            <button
              type="button"
              onClick={() => setRightPanel((p) => (p === 'queue' ? null : 'queue'))}
              title="Queue"
              aria-label="Toggle queue panel"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                rightPanel === 'queue' ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
              }`}
            >
              <ListMusic size={16} />
            </button>
            <button
              type="button"
              onClick={() => setIsVideoExpanded((v) => !v)}
              title={isVideoExpanded ? 'Hide video' : 'Show video'}
              aria-label="Toggle video preview"
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-colors ${
                isVideoExpanded ? 'bg-accent/15 text-accent' : 'text-ink-muted hover:text-ink hover:bg-white/[0.05]'
              }`}
            >
              <Video size={16} />
            </button>

            <div className="flex items-center gap-1.5 ml-1">
              <button
                type="button"
                onClick={() => setIsMuted((m) => !m)}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink"
              >
                {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={isMuted ? 0 : safeVolume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  const clamped = Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 80;
                  setVolume(clamped);
                  if (clamped > 0 && isMuted) setIsMuted(false);
                }}
                aria-label="Volume"
                className="studio-slider w-20"
                style={{
                  background: `linear-gradient(to right, #F7EFE4 ${isMuted ? 0 : safeVolume}%, rgba(255,255,255,0.14) ${isMuted ? 0 : safeVolume}%)`,
                  height: '4px',
                  borderRadius: '9999px',
                }}
              />
            </div>

            <div
              onClick={() => setIsVideoExpanded((v) => !v)}
              title="Click to expand video"
              className="w-[48px] h-[27px] rounded shrink-0 ml-1 bg-black/50 cursor-pointer border border-white/[0.06]"
            />
          </div>
        </footer>
      )}

      {/* Modals & Overlays */}
      <AnimatePresence>
        {isLyricsExpanded && currentSong && (
          <motion.div
            key="lyrics-expanded"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[95] bg-canvas flex flex-col overflow-hidden"
          >
            {currentSong.thumbnail && (
              <div
                className="absolute inset-0 bg-cover bg-center opacity-20 blur-3xl scale-125 pointer-events-none"
                style={{ backgroundImage: `url(${currentSong.thumbnail})` }}
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-canvas/80 via-canvas/90 to-canvas pointer-events-none" />
            <div className="relative z-10 flex-1 min-h-0">
              <LyricsView
                song={currentSong}
                currentTime={currentTime}
                onSeek={seekTo}
                expanded
                preferFullLyrics={settings.preferFullLyrics}
                likedSongIds={likedSongIds}
                onPlaySong={(s, ctx) => (currentSong?.id === s.id ? togglePlay() : playSong(s, ctx))}
                onToggleLike={toggleLikeSong}
                onAddToPlaylist={openAddToPlaylistPicker}
                onViewArtist={(a) => {
                  setIsLyricsExpanded(false);
                  viewArtist(a);
                }}
                onToggleExpand={() => setIsLyricsExpanded(false)}
                onClose={() => setIsLyricsExpanded(false)}
              />
            </div>
          </motion.div>
        )}

        {nowPlayingSheetTab && currentSong && (
          <NowPlayingSheet
            key="now-playing-sheet"
            song={currentSong}
            queue={playlist}
            isPlaying={isPlaying}
            isLiked={isCurrentLiked}
            isShuffle={isShuffle}
            isRepeat={isRepeat}
            currentTime={currentTime}
            duration={duration}
            initialTab={nowPlayingSheetTab}
            preferFullLyrics={settings.preferFullLyrics}
            likedSongIds={likedSongIds}
            onClose={() => setNowPlayingSheetTab(null)}
            onTogglePlay={togglePlay}
            onPrev={prevSong}
            onNext={nextSong}
            onSeek={seekTo}
            onToggleLike={toggleLikeSong}
            onToggleShuffle={() => setIsShuffle((v) => !v)}
            onToggleRepeat={() => setIsRepeat((v) => !v)}
            onAddToPlaylist={openAddToPlaylistPicker}
            onPlayFromQueue={(s) => (currentSong?.id === s.id ? togglePlay() : playSong(s))}
            onViewArtist={viewArtist}
            onToggleVideo={() => setIsVideoExpanded((v) => !v)}
          />
        )}

        {isTasteModalOpen && (
          <TasteOnboardingModal
            key="taste-modal"
            initialProfile={tasteProfile}
            learnedArtists={topLearnedArtists}
            isEditing={isTasteEditing}
            onSave={handleSaveTaste}
            onResetLearned={() => {
              setTasteWeights({});
              localStorage.removeItem('tuneTrailTasteWeights');
              showToast('Reset learned listening history', 'info');
            }}
            onClose={() => setIsTasteModalOpen(false)}
            safeFetch={safeFetch}
          />
        )}

        {isSettingsOpen && (
          <SettingsModal
            key="settings-modal"
            settings={settings}
            tasteProfile={tasteProfile}
            userEmail={user?.email || null}
            userName={user?.displayName || null}
            onUpdate={updateSettings}
            onEditTaste={() => {
              setIsTasteEditing(true);
              setIsTasteModalOpen(true);
            }}
            onOpenImport={openImportModal}
            onOpenStats={() => setIsStatsOpen(true)}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
            onExportLibrary={exportLibraryJson}
            onOpenAuth={() => {
              setAuthNotice('');
              setAuthError('');
              setIsAuthModalOpen(true);
            }}
            onSignOut={handleSignOut}
            onClose={() => setIsSettingsOpen(false)}
          />
        )}

        {isStatsOpen && (
          <ListeningStatsModal
            key="stats-modal"
            playStats={playStats}
            recentlyPlayed={recentlyPlayed}
            likedSongs={likedSongs}
            playlists={playlists}
            onPlaySong={playSong}
            onViewArtist={viewArtist}
            onClose={() => setIsStatsOpen(false)}
          />
        )}

        {isShortcutsOpen && (
          <KeyboardShortcutsModal key="shortcuts-modal" onClose={() => setIsShortcutsOpen(false)} />
        )}

        {isCoverModalOpen && selectedPlaylist && (
          <PlaylistCoverModal
            key="cover-modal"
            playlistName={selectedPlaylist.name}
            songs={selectedPlaylist.songs}
            currentCover={selectedPlaylist.coverUrl}
            onSave={(coverUrl) => updatePlaylistCover(selectedPlaylist.name, coverUrl)}
            onClose={() => setIsCoverModalOpen(false)}
          />
        )}

        {isRenameOpen && selectedPlaylist && (
          <div key="rename-pl" className="fixed inset-0 z-[105] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={(e) => {
                e.preventDefault();
                renamePlaylist(selectedPlaylist.name, renameValue);
                setIsRenameOpen(false);
              }}
              className="w-full max-w-sm bg-sidebar border border-line rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <h2 className="text-lg font-display font-semibold text-ink">Rename playlist</h2>
              <input
                type="text"
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                placeholder="New playlist name"
                className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsRenameOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-xs font-medium text-white"
                >
                  Save
                </button>
              </div>
            </motion.form>
          </div>
        )}

        {isImportOpen && (
          <ImportModal
            key="import-modal"
            job={importJob}
            onUpdateJob={updateImportJob}
            onStartTextImport={startBackgroundTextImport}
            onStartYoutubeImport={startBackgroundYoutubeImport}
            onCancelImport={cancelImportJob}
            onSavePartialImport={savePartialImport}
            onClearPreview={clearImportPreview}
            onClose={() => setIsImportOpen(false)}
            onCreatePlaylist={createPlaylist}
            safeFetch={safeFetch}
            showToast={showToast}
            isSpotifyAuthenticated={isSpotifyAuthenticated}
            isSpotifyConfigured={isSpotifyConfigured}
            spotifyPlaylists={spotifyPlaylists}
            spotifyTracks={spotifyTracks}
            selectedSpotifyPlaylist={selectedSpotifyPlaylist}
            isSpotifyPlaylistsLoading={isSpotifyPlaylistsLoading}
            isSpotifyTracksLoading={isSpotifyTracksLoading}
            onConnectSpotify={connectSpotify}
            onLogoutSpotify={logoutSpotify}
            onFetchSpotifyTracks={fetchSpotifyTracks}
            onImportSpotifyPlaylist={() =>
              selectedSpotifyPlaylist && importSpotifyTracksToPlaylist(spotifyTracks, selectedSpotifyPlaylist.name)
            }
            onImportManualSpotify={importManualSpotify}
            spotifyError={spotifyError}
          />
        )}

        {duplicateWarning && (
          <DuplicateAddWarningModal
            key="dup-warn"
            song={duplicateWarning.song}
            playlistName={duplicateWarning.playlistName}
            onCancel={() => setDuplicateWarning(null)}
            onConfirmAdd={() => {
              const { song, playlistName } = duplicateWarning;
              setDuplicateWarning(null);
              addSongToPlaylist(song, playlistName, true);
            }}
          />
        )}

        {duplicateCleanerTarget && (
          <DuplicateCleanerModal
            key="dup-clean"
            playlistName={
              duplicateCleanerTarget === 'liked' ? 'Liked Songs' : selectedPlaylist?.name || 'Playlist'
            }
            duplicates={duplicateCleanerTarget === 'liked' ? likedDuplicates : selectedPlaylistDuplicates}
            onClose={() => setDuplicateCleanerTarget(null)}
            onRemoveAll={() => cleanDuplicatesIn(duplicateCleanerTarget)}
          />
        )}

        {isCreatePlaylistOpen && (
          <div key="create-pl" className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.form
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onSubmit={(e) => {
                e.preventDefault();
                createPlaylist(newPlaylistName);
                setNewPlaylistName('');
                setIsCreatePlaylistOpen(false);
              }}
              className="w-full max-w-sm bg-sidebar border border-line rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <h2 className="text-lg font-display font-semibold text-ink">New playlist</h2>
              <input
                autoFocus
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="Playlist name"
                className="w-full bg-canvas border border-line rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreatePlaylistOpen(false)}
                  className="px-4 py-2 text-sm text-ink-muted hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newPlaylistName.trim()}
                  className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-sm font-medium text-white disabled:opacity-40"
                >
                  Create
                </button>
              </div>
            </motion.form>
          </div>
        )}

        {songToAddToPlaylist && (
          <div key="add-to-pl" className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-sm bg-sidebar border border-line rounded-2xl p-5 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-display font-semibold text-ink">Add to playlist</h2>
                <button
                  type="button"
                  onClick={() => setSongToAddToPlaylist(null)}
                  className="text-ink-faint hover:text-ink"
                  aria-label="Close"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-ink-muted truncate">{formatSongDisplay(songToAddToPlaylist).title}</p>
              <div className="max-h-60 overflow-y-auto custom-scrollbar divide-y divide-white/[0.05]">
                {playlists.length === 0 ? (
                  <p className="text-xs text-ink-faint py-4 text-center">No playlists yet</p>
                ) : (
                  playlists.map((pl) => {
                    const already = Boolean(isSongDuplicateInList(songToAddToPlaylist, pl.songs));
                    return (
                      <button
                        key={pl.name}
                        type="button"
                        onClick={() => addSongToPlaylist(songToAddToPlaylist, pl.name)}
                        className="w-full flex items-center justify-between py-2.5 px-2 rounded-lg hover:bg-white/[0.05] text-left"
                      >
                        <span className="text-sm text-ink truncate">{pl.name}</span>
                        {already ? (
                          <span className="text-[11px] text-amber-300 font-medium shrink-0">Added</span>
                        ) : (
                          <Plus size={14} className="text-ink-faint shrink-0" />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSongToAddToPlaylist(null);
                  openCreatePlaylistModal();
                }}
                className="w-full py-2 rounded-lg bg-surface hover:bg-surface-hover border border-line text-xs font-medium text-ink"
              >
                Create new playlist
              </button>
            </motion.div>
          </div>
        )}

        {isSleepTimerOpen && (
          <div key="sleep-timer" className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="w-full max-w-xs bg-sidebar border border-line rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-display font-semibold text-ink">Sleep timer</h2>
                <button type="button" onClick={() => setIsSleepTimerOpen(false)} className="text-ink-faint hover:text-ink">
                  <X size={16} />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {[15, 30, 45, 60].map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    onClick={() => {
                      setSleepTimer(mins);
                      setIsSleepTimerOpen(false);
                      showToast(`Sleep timer set for ${mins} minutes`, 'success');
                    }}
                    className={`py-3 rounded-xl border text-sm font-medium tabular-nums transition-colors ${
                      sleepTimer === mins
                        ? 'bg-accent/15 border-accent text-accent'
                        : 'bg-surface border-line text-ink hover:bg-surface-hover'
                    }`}
                  >
                    {mins} min
                  </button>
                ))}
              </div>
              {sleepTimer !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setSleepTimer(null);
                    setIsSleepTimerOpen(false);
                    showToast('Sleep timer cancelled', 'info');
                  }}
                  className="w-full py-2.5 rounded-lg text-xs font-medium text-red-400 hover:bg-red-500/10"
                >
                  Cancel timer ({sleepTimer}m left)
                </button>
              )}
            </motion.div>
          </div>
        )}

        {/* Redesigned Sign-In Modal (Google + ANY Email) */}
        {isAuthModalOpen && (
          <div key="auth-modal" className="fixed inset-0 z-[115] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              className="w-full max-w-md bg-sidebar border border-line rounded-2xl overflow-hidden shadow-2xl"
            >
              <div className="relative px-7 pt-7 pb-5 border-b border-line bg-gradient-to-br from-accent/10 via-transparent to-transparent">
                <button
                  type="button"
                  onClick={() => setIsAuthModalOpen(false)}
                  aria-label="Close sign in"
                  className="absolute top-4 right-4 w-8 h-8 rounded-lg flex items-center justify-center text-ink-faint hover:text-ink hover:bg-white/[0.06]"
                >
                  <X size={16} />
                </button>
                <BrandLogo size="md" />
                <h2 className="text-2xl font-display font-bold text-ink mt-4">
                  {authMode === 'signin' ? 'Welcome back' : 'Create your account'}
                </h2>
                <p className="text-xs text-ink-muted mt-1">
                  Sync liked songs, playlists, and your music taste across every device.
                </p>
              </div>

              <div className="p-7 space-y-5">
                {authNotice && (
                  <p className="text-xs text-accent bg-accent/10 border border-accent/25 px-3.5 py-2.5 rounded-xl leading-relaxed">
                    {authNotice}
                  </p>
                )}

                {authError && (
                  <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 rounded-xl leading-relaxed">
                    {authError}
                  </p>
                )}

                <button
                  type="button"
                  disabled={isAuthLoading}
                  onClick={handleGoogleSignIn}
                  className="w-full h-11 rounded-xl bg-ink text-canvas text-sm font-semibold hover:opacity-92 transition-opacity disabled:opacity-50 flex items-center justify-center gap-2.5"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                    <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                    <path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                    <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                  </svg>
                  Continue with Google
                </button>

                <div className="relative flex items-center">
                  <div className="flex-1 border-t border-line" />
                  <span className="px-3 text-[11px] text-ink-faint">or use any email</span>
                  <div className="flex-1 border-t border-line" />
                </div>

                <form onSubmit={handleEmailAuth} className="space-y-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-ink-muted block">Email address</label>
                    <input
                      type="email"
                      required
                      value={authEmail}
                      onChange={(e) => setAuthEmail(e.target.value)}
                      placeholder="you@example.com"
                      autoComplete="email"
                      className="w-full h-10 bg-canvas border border-line rounded-xl px-3.5 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-ink-muted block">Password</label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={authPassword}
                        onChange={(e) => setAuthPassword(e.target.value)}
                        placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Your password'}
                        autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                        className="w-full h-10 bg-canvas border border-line rounded-xl pl-3.5 pr-10 text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink"
                      >
                        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={isAuthLoading}
                    className="w-full h-10 mt-1 rounded-xl bg-accent hover:bg-accent-hover text-sm font-semibold text-white transition-colors disabled:opacity-50"
                  >
                    {isAuthLoading ? 'Please wait...' : authMode === 'signin' ? 'Sign in' : 'Create account'}
                  </button>
                </form>

                <button
                  type="button"
                  onClick={() => {
                    setAuthError('');
                    setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                  }}
                  className="w-full text-center text-xs text-ink-muted hover:text-ink"
                >
                  {authMode === 'signin' ? "New to Tune Trail? Create an account" : 'Already have an account? Sign in'}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Subtle Toast Notification with Optional Undo */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className={`fixed left-1/2 -translate-x-1/2 z-[120] px-4 py-2 rounded-full bg-surface border border-line shadow-xl text-xs font-medium text-ink whitespace-nowrap flex items-center gap-3 ${
              isMobile ? 'bottom-[134px]' : 'bottom-[94px]'
            }`}
          >
            <span>{toast.message}</span>
            {toast.undoAction && (
              <button
                type="button"
                onClick={() => {
                  const fn = toast.undoAction;
                  setToast(null);
                  fn?.();
                }}
                className="text-accent hover:text-accent-hover font-semibold inline-flex items-center gap-1"
              >
                <Undo2 size={12} />
                Undo
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
