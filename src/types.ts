export interface Song {
  id: string;
  title: string;
  thumbnail: string;
  uploaderName: string;
  duration: string | number;
  durationSeconds?: number;
  addedAt?: number;
}

export interface Album {
  id: string;
  title: string;
  thumbnail: string;
  uploaderName: string;
  duration?: string;
}

export interface Playlist {
  name: string;
  songs: Song[];
  createdAt?: number;
  coverUrl?: string;
  isPublic?: boolean;
  publicId?: string;
}

export interface CuratedPlaylistMeta {
  slug: string;
  title: string;
  subtitle: string;
  gradient: string;
  songCount: number;
  previewArt?: string[];
}

export interface Artist {
  name: string;
  thumbnail: string;
}

export interface LyricLine {
  time: number;
  text: string;
}

export interface LyricsData {
  found: boolean;
  synced: LyricLine[];
  plain: string | null;
  instrumental?: boolean;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  source: string | null;
}

export interface ImportEntry {
  raw: string;
  title: string;
  artist?: string;
  album?: string;
  durationSeconds?: number;
}

export interface ImportPreviewItem {
  originalQuery: string;
  song: Song | null;
  confidence?: number;
  alternatives?: Song[];
  expectedArtist?: string;
}

export type ImportJobStatus = 'idle' | 'running' | 'ready' | 'error';

export type SortOption = 'default' | 'title-asc' | 'title-desc' | 'artist-asc' | 'duration-asc' | 'duration-desc';
export type AccentId = 'ember' | 'ocean' | 'emerald' | 'rose' | 'amber' | 'violet';

export interface AppSettings {
  accent: AccentId;
  compactRows: boolean;
  autoOpenLyrics: boolean;
  preferFullLyrics: boolean;
  defaultSort: SortOption;
  warnDuplicates: boolean;
  autoplaySimilar: boolean;
  sidebarOpenOnStart: boolean;
  displayName: string;
}

export interface TasteProfile {
  completed: boolean;
  artists: Artist[];
  genres: string[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  accent: 'ember',
  compactRows: false,
  autoOpenLyrics: false,
  preferFullLyrics: false,
  defaultSort: 'default',
  warnDuplicates: true,
  autoplaySimilar: true,
  sidebarOpenOnStart: false,
  displayName: '',
};

export const ACCENT_THEMES: { id: AccentId; label: string; color: string; hover: string }[] = [
  { id: 'ember', label: 'Sunburst', color: '#E08A30', hover: '#F2A34B' },
  { id: 'amber', label: 'Gold', color: '#D4A03E', hover: '#E8B85A' },
  { id: 'rose', label: 'Canyon', color: '#C95B48', hover: '#DF7460' },
  { id: 'emerald', label: 'Pine', color: '#3F9A6E', hover: '#58B487' },
  { id: 'ocean', label: 'Slate', color: '#4A89B8', hover: '#68A4D1' },
  { id: 'violet', label: 'Dusk', color: '#8C6AB0', hover: '#A484C7' },
];

export const ALL_GENRES = [
  'Country', 'Pop', 'Hip-Hop', 'Rock', 'Indie', 'R&B', 'Alternative',
  'Electronic', 'Latin', 'Folk', 'Acoustic', 'Jazz', 'Metal', 'K-Pop', 'Soul', 'Lo-Fi',
];

export interface TasteWeightEntry {
  artist: string;
  score: number;
  plays: number;
  likes: number;
  skips: number;
  completions: number;
  lastUpdated: number;
}

export type ViewSection = 'home' | 'library' | 'liked' | 'playlist' | 'artist' | 'song' | 'users';
export type RightPanelMode = 'lyrics' | 'queue' | null;
