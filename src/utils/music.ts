import { ImportEntry, Song, SortOption } from '../types';

export const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

export function extractYouTubeVideoId(rawId: unknown): string | null {
  if (typeof rawId !== 'string') return null;
  const trimmed = rawId.trim();
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;
  const match = trimmed.match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/)([a-zA-Z0-9_-]{11})/);
  return match ? match[1] : null;
}

const NON_SONG_CLIENT_RE = /\b(mashups?|megamix(?:es)?|mega[\s-]?mix|year[\s-]?end|best of|best hits|top\s?\d+|playlists?|non[\s-]?stop|full album|compilations?|mixtapes?|podcasts?|interviews?|reactions?|reviews?|tutorials?|lessons?|behind the scenes|making of|trailers?|teasers?|documentary|full concert|full show|live stream|livestream|dj set|continuous mix|music mix|study mix|chill mix|sleep mix|workout mix|hits mix|party mix|tiktok songs|viral songs|radio hits|weekly hits|must[\s-]?listen|original song\s*20\d{2}|emotional\s+indie\s+pop\s+rock|type\s+beat|free\s+beat|instrumental\s+beat|lofi\s+beat|beats\s+to|medley|bootleg|nightcore|8d\s+audio|sped\s+up|slowed\s*[\+&]\s*reverb|karaoke\s+version|backing\s+track|friday\s+night\s+funkin|fnf|hit\s+single\s+real|silly\s+billy|parody|ringtone|ambience|background\s+music|1\s?hour|2\s?hours?|3\s?hours?|10\s?hours?|120\+|100\+|150\+|88\s+pop|\d+\+\s*(?:pop\s*)?songs)\b/i;
const NON_SONG_CLIENT_CHANNEL_RE = /\b(andywumusicland|andy\s?wu|mashups?|megamix|top\s?hits\s?vibes|revive\s+music|twilight\s+dream|nightcore|type\s+beats?|compilation|mixes|radio\s+hits|karaoke|lyrics?\s+channel|fan\s+page|fan\s+account|reaction|updates|daily\s+music|music\s+archive|dj\s+mix|latest\s+country|zj\s+liquid|mobayson)\b/i;

export function parseDurationToSeconds(duration: string | number | undefined): number {
  if (typeof duration === 'number' && Number.isFinite(duration)) return duration;
  if (typeof duration !== 'string') return 0;
  const parts = duration.trim().split(':').map(Number);
  if (parts.length < 2 || parts.some(n => Number.isNaN(n))) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function isSongEntry(song: Song | null | undefined): boolean {
  if (!song || !extractYouTubeVideoId(song.id)) return false;
  const title = String(song.title || '');
  const uploader = String(song.uploaderName || '');
  if (NON_SONG_CLIENT_RE.test(title)) return false;
  if (NON_SONG_CLIENT_CHANNEL_RE.test(uploader)) return false;
  if (/^\s*\[free\]/i.test(title)) return false;
  const secs = song.durationSeconds || parseDurationToSeconds(song.duration);
  if (secs > 0 && (secs < 60 || secs > 480)) return false;
  return true;
}

export function cleanArtistName(raw: string | undefined): string {
  if (!raw) return 'Unknown artist';
  return raw
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\bVEVO\b/gi, '')
    .replace(/\bOfficial\s*(Music|Channel|Audio)?\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim() || raw.trim();
}

export function formatSongDisplay(song: Song): { title: string; artist: string } {
  const rawTitle = String(song.title || 'Untitled');
  let artist = cleanArtistName(song.uploaderName);

  let title = rawTitle
    .replace(/\[[^\]]*(official|video|audio|lyric|lyrics|hd|4k|hq|visualizer|mv|remaster|explicit|clean|prod|music)[^\]]*\]/gi, '')
    .replace(/\([^\)]*(official|video|audio|lyric|lyrics|hd|4k|hq|visualizer|mv|remaster|explicit|clean|prod|music)[^\)]*\)/gi, '')
    .replace(/\|.*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const dashMatch = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    if (left.length > 0 && left.length <= 42 && right.length > 0) {
      artist = cleanArtistName(left);
      title = right;
    }
  }

  title = title.replace(/^["'“”]+|["'“”]+$/g, '').trim() || rawTitle;
  return { title, artist };
}

export function getNormalizedSongKey(song: Song): string {
  const { title, artist } = formatSongDisplay(song);
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/\s*(feat\.?|ft\.?)\s+[^-|•]+/gi, '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return `${clean(title)}::${clean(artist)}`;
}

export function isSongDuplicateInList(song: Song, list: Song[]): Song | null {
  const songKey = getNormalizedSongKey(song);
  for (const existing of list) {
    if (existing.id === song.id) return existing;
    if (getNormalizedSongKey(existing) === songKey) return existing;
  }
  return null;
}

export function findDuplicatesInList(list: Song[]): { song: Song; indices: number[] }[] {
  const groups = new Map<string, { song: Song; indices: number[] }>();
  list.forEach((song, idx) => {
    const key = getNormalizedSongKey(song);
    const existing = groups.get(key);
    if (existing) {
      existing.indices.push(idx);
    } else {
      groups.set(key, { song, indices: [idx] });
    }
  });
  return Array.from(groups.values()).filter((g) => g.indices.length > 1);
}

export function removeDuplicatesKeepFirst(list: Song[]): { cleaned: Song[]; removedCount: number } {
  const seen = new Set<string>();
  const cleaned: Song[] = [];
  for (const song of list) {
    const key = getNormalizedSongKey(song);
    if (seen.has(song.id) || seen.has(key)) continue;
    seen.add(song.id);
    seen.add(key);
    cleaned.push(song);
  }
  return { cleaned, removedCount: list.length - cleaned.length };
}

export function sortSongs(list: Song[], sort: SortOption): Song[] {
  if (sort === 'default') return list;
  const copy = [...list];
  copy.sort((a, b) => {
    const da = formatSongDisplay(a);
    const db = formatSongDisplay(b);
    if (sort === 'title-asc') return da.title.localeCompare(db.title);
    if (sort === 'title-desc') return db.title.localeCompare(da.title);
    if (sort === 'artist-asc') return da.artist.localeCompare(db.artist) || da.title.localeCompare(db.title);
    const sa = a.durationSeconds || parseDurationToSeconds(a.duration);
    const sb = b.durationSeconds || parseDurationToSeconds(b.duration);
    if (sort === 'duration-asc') return sa - sb;
    if (sort === 'duration-desc') return sb - sa;
    return 0;
  });
  return copy;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function formatDurationLabel(duration: string | number | undefined): string {
  if (typeof duration === 'number') return formatTime(duration);
  if (typeof duration === 'string' && duration.trim().length > 0) return duration.trim();
  return '';
}

export function getBestThumbnail(song: Song | null | undefined): string {
  if (!song) return '';
  const id = extractYouTubeVideoId(song.id);
  if (song.thumbnail && !song.thumbnail.includes('no_thumbnail') && !song.thumbnail.includes('default.jpg')) {
    return song.thumbnail;
  }
  return id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : song.thumbnail || '';
}

export function safeJsonParse<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseCsvRow(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function cleanTrackSegment(s: string): string {
  return s
    .replace(/^\d{1,4}[\.\)\]]\s+/, '')
    .replace(/\s+/g, ' ')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

export function parseImportEntries(raw: string, artistFilter = ''): ImportEntry[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  if (lines.length === 0) return [];

  // Detect CSV / TSV header row (e.g., Spotify / Exportify / Apple Music / TuneMyMusic exports)
  const firstLine = lines[0];
  const isTsv = firstLine.includes('\t') && firstLine.split('\t').length >= 2;
  const isCsv = !isTsv && firstLine.includes(',') && parseCsvRow(firstLine).length >= 2;

  if (isCsv || isTsv) {
    const headerCols = (isTsv ? firstLine.split('\t') : parseCsvRow(firstLine)).map((h) => h.toLowerCase());
    const findCol = (patterns: RegExp[]) => headerCols.findIndex((h) => patterns.some((re) => re.test(h)));
    const titleIdx = findCol([/^track\s*name$/, /^song\s*name$/, /^title$/, /^name$/, /^track$/, /^song$/]);
    const artistIdx = findCol([/artist\s*name/, /^artist/, /^performer/, /^by$/]);
    const albumIdx = findCol([/album\s*name/, /^album$/]);
    const durMsIdx = findCol([/duration\s*\(?ms\)?/, /length\s*\(?ms\)?/]);
    const durSecIdx = findCol([/duration\s*\(?s(ec)?\)?/, /^duration$/, /^length$/]);

    if (titleIdx !== -1) {
      const entries: ImportEntry[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = isTsv ? lines[i].split('\t').map((c) => c.trim()) : parseCsvRow(lines[i]);
        const title = cleanTrackSegment(cols[titleIdx] || '');
        if (!title) continue;
        // Spotify Exportify puts multiple artists separated by ";" or ","
        let artistRaw = artistIdx !== -1 ? (cols[artistIdx] || '').trim() : '';
        if (artistRaw.includes(';')) artistRaw = artistRaw.split(';')[0].trim();
        const artist = artistRaw || artistFilter.trim() || undefined;
        const album = albumIdx !== -1 ? (cols[albumIdx] || '').trim() || undefined : undefined;
        let durationSeconds: number | undefined;
        if (durMsIdx !== -1 && cols[durMsIdx]) {
          const ms = Number(cols[durMsIdx]);
          if (Number.isFinite(ms) && ms > 10000) durationSeconds = Math.round(ms / 1000);
        } else if (durSecIdx !== -1 && cols[durSecIdx]) {
          const val = cols[durSecIdx];
          if (val.includes(':')) {
            const parsed = parseDurationToSeconds(val);
            if (parsed > 10) durationSeconds = parsed;
          } else {
            const num = Number(val);
            if (Number.isFinite(num) && num > 10) durationSeconds = Math.round(num > 10000 ? num / 1000 : num);
          }
        }
        entries.push({
          raw: artist ? `${artist} - ${title}` : title,
          title,
          artist,
          album,
          durationSeconds,
        });
      }
      if (entries.length > 0) return entries;
    }
  }

  // Fallback line-by-line parser for plain TXT / unordered CSV / pasted lists
  const fallbackArtist = artistFilter.trim() || undefined;
  return lines
    .filter((line, idx) => {
      if (idx === 0 && /^(track|song|title|name|artist)\s*[,;\t]/i.test(line)) return false;
      return true;
    })
    .map((line): ImportEntry | null => {
      const cleaned = cleanTrackSegment(line);
      if (!cleaned) return null;

      // Tab separated: Artist \t Title or Title \t Artist
      if (cleaned.includes('\t')) {
        const parts = cleaned.split('\t').map((p) => cleanTrackSegment(p)).filter(Boolean);
        if (parts.length >= 2) {
          return {
            raw: `${parts[0]} - ${parts[1]}`,
            artist: parts[0],
            title: parts[1],
          };
        }
      }

      // Headerless CSV: "Title","Artist" or Title, Artist
      if (cleaned.includes(',') && !/^"[^"]+"$/.test(cleaned)) {
        const cols = parseCsvRow(cleaned).filter(Boolean);
        if (cols.length >= 2 && cols[0].length <= 80 && cols[1].length <= 60) {
          return {
            raw: `${cols[0]} - ${cols[1]}`,
            title: cleanTrackSegment(cols[0]),
            artist: cleanTrackSegment(cols[1]),
          };
        }
      }

      // "Title by Artist"
      const byMatch = cleaned.match(/^(.+?)\s+by\s+(.+)$/i);
      if (byMatch && byMatch[1].length <= 70 && byMatch[2].length <= 45) {
        return {
          raw: `${byMatch[2].trim()} - ${byMatch[1].trim()}`,
          title: cleanTrackSegment(byMatch[1]),
          artist: cleanTrackSegment(byMatch[2]),
        };
      }

      // "Artist - Title" (handles en-dash, em-dash, spaced hyphen)
      const dashMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      if (dashMatch) {
        const left = cleanTrackSegment(dashMatch[1]);
        const right = cleanTrackSegment(dashMatch[2]);
        if (left && right) {
          return {
            raw: `${left} - ${right}`,
            artist: left,
            title: right,
          };
        }
      }

      return {
        raw: cleaned,
        title: cleaned,
        artist: fallbackArtist,
      };
    })
    .filter((entry): entry is ImportEntry => entry !== null && entry.title.length > 0);
}

export function parseImportLines(raw: string): string[] {
  return parseImportEntries(raw).map((e) => e.raw);
}
