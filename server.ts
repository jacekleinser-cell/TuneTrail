import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import ytSearchModule from "yt-search";
const ytSearchRaw = (ytSearchModule as any).default || ytSearchModule;

// Shared fast TTL cache + in-flight deduplication across all YouTube lookups
const ytQueryCache = new Map<string, { value: any; expiresAt: number }>();
const ytQueryInFlight = new Map<string, Promise<any>>();
const YT_CACHE_TTL_MS = 5 * 60 * 1000;

const ytSearch = async (query: any): Promise<any> => {
  const key = typeof query === 'string' ? `s:${query.trim().toLowerCase()}` : `o:${JSON.stringify(query)}`;
  const cached = ytQueryCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const inflight = ytQueryInFlight.get(key);
  if (inflight) return inflight;

  const promise = Promise.resolve(ytSearchRaw(query))
    .then((value) => {
      if (ytQueryCache.size > 400) {
        const firstKey = ytQueryCache.keys().next().value;
        if (firstKey) ytQueryCache.delete(firstKey);
      }
      ytQueryCache.set(key, { value, expiresAt: Date.now() + YT_CACHE_TTL_MS });
      return value;
    })
    .finally(() => {
      ytQueryInFlight.delete(key);
    });

  ytQueryInFlight.set(key, promise);
  return promise;
};
import cookieParser from "cookie-parser";
import axios from "axios";
import dotenv from "dotenv";
import ytdl from "@distube/ytdl-core";
import Database from "better-sqlite3";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(cookieParser());

  // Spotify OAuth Config
  const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID?.trim();
  const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  
  const getRedirectUri = () => {
    const normalizedAppUrl = process.env.APP_URL?.trim()?.replace(/\/$/, "");
    return normalizedAppUrl 
      ? `${normalizedAppUrl}/api/auth/spotify/callback` 
      : `http://localhost:3000/api/auth/spotify/callback`;
  };

  // Spotify Client Credentials Flow (for public data without user login)
  let systemToken: string | null = null;
  let systemTokenExpiry = 0;

  const getSystemToken = async () => {
    if (systemToken && Date.now() < systemTokenExpiry) {
      return systemToken;
    }

    if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
      throw new Error("Spotify credentials missing in app settings.");
    }

    try {
      console.log("Spotify: Fetching system token (Client Credentials)...");
      const response = await axios.post("https://accounts.spotify.com/api/token", 
        new URLSearchParams({ grant_type: "client_credentials" }).toString(),
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString("base64")}`,
          },
          timeout: 10000
        }
      );
      systemToken = response.data.access_token;
      systemTokenExpiry = Date.now() + (response.data.expires_in * 1000) - 60000;
      return systemToken;
    } catch (err: any) {
      if (err.response?.status === 403) {
        throw new Error("Spotify API Error: Access Forbidden (403). This usually means the owner of the Spotify Developer App lacks a Premium subscription, which is now required for API access.");
      }
      const errorDetail = err.response?.data;
      const message = typeof errorDetail === 'object' ? (errorDetail.error?.message || errorDetail.error_description || JSON.stringify(errorDetail)) : (errorDetail || err.message);
      console.error("Spotify System Token Error:", message);
      throw new Error(`Spotify Token Error: ${message}`);
    }
  };

  // API route to get current config
  app.get("/api/config", (req, res) => {
    res.json({
      spotifyClientId: SPOTIFY_CLIENT_ID ? "Set" : "Missing",
      spotifyClientSecret: SPOTIFY_CLIENT_SECRET ? "Set" : "Missing",
      spotifyAuthenticated: Boolean(req.cookies?.spotify_access_token),
      appUrl: process.env.APP_URL || "Not set",
      redirectUri: getRedirectUri(),
      nodeEnv: process.env.NODE_ENV || "development"
    });
  });

  const SPOTIFY_COOKIE_CLEAR_OPTS = {
    httpOnly: true,
    secure: true,
    sameSite: "none" as const,
  };

  const handleSpotifyApiError = (
    res: express.Response,
    err: any,
    context: string,
    clearCookieOnAuthError = false
  ) => {
    if (err.response) {
      const status = err.response.status || 500;
      const rawData = err.response.data;
      let message = "";

      if (typeof rawData === "string") {
        if (rawData.includes("<html") || rawData.includes("<!DOCTYPE")) {
          message = "Spotify returned an error page. Try the free Public Link or CSV importer instead.";
        } else {
          message = rawData.trim();
        }
      } else if (rawData && typeof rawData === "object") {
        message = rawData.error?.message || rawData.message || rawData.error_description || "";
        if (typeof rawData.error === "string" && !message) {
          message = rawData.error;
        }
      }

      const lowerMsg = String(message).toLowerCase();

      if (
        status === 403 &&
        (lowerMsg.includes("not be registered") || lowerMsg.includes("developer.spotify.com/dashboard"))
      ) {
        if (clearCookieOnAuthError) {
          res.clearCookie("spotify_access_token", SPOTIFY_COOKIE_CLEAR_OPTS);
        }
        console.warn(`Spotify (${context}): User account is not registered on the Developer Dashboard (403 Dev Mode).`);
        return res.status(403).json({
          error: {
            code: "SPOTIFY_USER_NOT_REGISTERED",
            message:
              "Your Spotify account isn't added as a test user on this Spotify Developer app. Add your Spotify email in developer.spotify.com/dashboard → User Management, or use the free Public Link / CSV importer below.",
          },
        });
      }

      if (lowerMsg.includes("premium subscription")) {
        if (clearCookieOnAuthError) {
          res.clearCookie("spotify_access_token", SPOTIFY_COOKIE_CLEAR_OPTS);
        }
        console.warn(`Spotify (${context}): App owner Premium subscription required (403).`);
        return res.status(403).json({
          error: {
            code: "SPOTIFY_PREMIUM_REQUIRED",
            message:
              "Spotify requires an active Premium subscription for the owner of the Spotify Developer App. Use the free Public Link or CSV importer instead.",
          },
        });
      }

      if (status === 401 && clearCookieOnAuthError) {
        res.clearCookie("spotify_access_token", SPOTIFY_COOKIE_CLEAR_OPTS);
      }

      console.warn(`Spotify API Warning (${context}):`, status, message || "Unknown error");
      return res.status(status).json({
        error: {
          code: `SPOTIFY_HTTP_${status}`,
          message: message || `Spotify request failed (${status}).`,
        },
      });
    }

    console.error(`Spotify Fetch Exception (${context}):`, err.message);
    return res.status(500).json({
      error: {
        code: "SPOTIFY_FETCH_ERROR",
        message: `Failed to reach Spotify (${context}).`,
        details: err.message,
      },
    });
  };

  // API route to clear session
  app.get("/api/auth/spotify/logout", (req, res) => {
    res.clearCookie("spotify_access_token", SPOTIFY_COOKIE_CLEAR_OPTS);
    res.json({ success: true });
  });

  // API route for search suggestions
  app.get("/api/suggestions", async (req, res) => {
    const q = req.query.q as string;
    if (!q) return res.json([]);
    try {
      const response = await axios.get(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(q)}`);
      res.json(response.data[1] || []);
    } catch (err) {
      res.json([]);
    }
  });

  // Bounded single-use CSRF state store for Spotify OAuth
  const spotifyOauthStates = new Map<string, { nonceHash: string; expiresAt: number }>();

  const pruneSpotifyStates = () => {
    const now = Date.now();
    for (const [k, v] of spotifyOauthStates.entries()) {
      if (v.expiresAt < now) spotifyOauthStates.delete(k);
    }
    if (spotifyOauthStates.size > 200) {
      const oldest = spotifyOauthStates.keys().next().value;
      if (oldest) spotifyOauthStates.delete(oldest);
    }
  };

  // API route to get Spotify Auth URL
  app.get("/api/auth/spotify", (req, res) => {
    res.setHeader('Content-Type', 'application/json');

    if (!SPOTIFY_CLIENT_ID) {
      return res.status(500).json({ error: "Spotify Client ID is missing. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Settings > Secrets." });
    }

    pruneSpotifyStates();
    const state = crypto.randomBytes(24).toString("hex");
    const nonce = crypto.randomBytes(24).toString("hex");
    const nonceHash = crypto.createHash("sha256").update(nonce).digest("hex");
    spotifyOauthStates.set(state, { nonceHash, expiresAt: Date.now() + 10 * 60 * 1000 });

    res.cookie("spotify_oauth_nonce", nonce, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      path: "/api/auth/spotify/callback",
      maxAge: 10 * 60 * 1000,
    });

    const scope = "user-library-read playlist-read-private playlist-read-collaborative";
    const redirectUri = getRedirectUri();
    const params = new URLSearchParams({
      response_type: "code",
      client_id: SPOTIFY_CLIENT_ID || "",
      scope,
      redirect_uri: redirectUri,
      state,
    });
    res.json({ url: `https://accounts.spotify.com/authorize?${params.toString()}` });
  });

  // Spotify Auth Callback
  app.get(["/api/auth/spotify/callback", "/api/auth/spotify/callback/"], async (req, res) => {
    const code = req.query.code as string;
    const state = req.query.state as string;
    const nonceCookie = req.cookies?.spotify_oauth_nonce as string;
    res.clearCookie("spotify_oauth_nonce", { path: "/api/auth/spotify/callback" });

    if (!code) return res.status(400).send("No code provided");

    const saved = state ? spotifyOauthStates.get(state) : undefined;
    if (state) spotifyOauthStates.delete(state);
    if (!saved || saved.expiresAt < Date.now() || !nonceCookie) {
      return res.status(400).send("Invalid or expired Spotify session. Please try connecting again.");
    }
    const incomingHash = crypto.createHash("sha256").update(nonceCookie).digest();
    const expectedHash = Buffer.from(saved.nonceHash, "hex");
    if (incomingHash.length !== expectedHash.length || !crypto.timingSafeEqual(incomingHash, expectedHash)) {
      return res.status(400).send("Spotify security verification failed. Please try again.");
    }

    if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
      return res.status(500).send("Spotify keys are missing. Please add them in Settings > Secrets.");
    }

    try {
      const response = await axios.post("https://accounts.spotify.com/api/token", 
        new URLSearchParams({
          grant_type: "authorization_code",
          code: code,
          redirect_uri: getRedirectUri(),
        }).toString(),
        {
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Authorization: `Basic ${Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString("base64")}`,
          },
          timeout: 10000
        }
      );

      const data = response.data;
      if (data.error) throw new Error(data.error_description || data.error);

      res.cookie("spotify_access_token", data.access_token, {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        maxAge: data.expires_in * 1000,
      });

      res.send(`
        <!doctype html>
        <html>
          <body>
            <script>
              if (window.opener) {
                window.opener.postMessage({ type: 'SPOTIFY_AUTH_SUCCESS' }, window.location.origin);
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
            <p>Authentication successful. This window should close automatically.</p>
          </body>
        </html>
      `);
    } catch (err: any) {
      console.error("Spotify auth error:", err);
      res.status(500).send(`Authentication failed: ${err.message}`);
    }
  });

  // Paginate ALL tracks from a Spotify playlist or album (up to maxTracks, default 5000)
  const fetchAllSpotifyPlaylistTracks = async (
    kind: 'playlist' | 'album',
    id: string,
    token: string,
    maxTracks = 5000
  ): Promise<{ name: string; tracks: { title: string; artist: string; durationSeconds: number }[]; total: number; rawItems: any[] }> => {
    const endpoint =
      kind === 'album'
        ? `https://api.spotify.com/v1/albums/${encodeURIComponent(id)}`
        : `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}`;

    const metaRes = await axios.get(endpoint, {
      params: { fields: kind === 'album' ? 'name,artists,tracks.total' : 'name,tracks.total' },
      headers: { Authorization: `Bearer ${token}` },
      timeout: 12000,
    });
    const name = String(metaRes.data?.name || 'Spotify Import').trim();
    const totalExpected = Number(metaRes.data?.tracks?.total || 0);
    const fallbackArtist = kind === 'album' ? String(metaRes.data?.artists?.[0]?.name || '') : '';

    const tracksUrl =
      kind === 'album'
        ? `https://api.spotify.com/v1/albums/${encodeURIComponent(id)}/tracks`
        : `https://api.spotify.com/v1/playlists/${encodeURIComponent(id)}/tracks`;

    const pageLimit = kind === 'album' ? 50 : 100;
    const rawItems: any[] = [];
    const tracks: { title: string; artist: string; durationSeconds: number }[] = [];
    let offset = 0;

    while (tracks.length < maxTracks) {
      let pageRes;
      try {
        pageRes = await axios.get(tracksUrl, {
          params: { limit: pageLimit, offset },
          headers: { Authorization: `Bearer ${token}` },
          timeout: 15000,
        });
      } catch (err: any) {
        if (err.response?.status === 429) {
          const retryAfter = Math.min(5, Number(err.response.headers?.['retry-after'] || 1));
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
        throw err;
      }

      const items = Array.isArray(pageRes.data?.items) ? pageRes.data.items : [];
      if (items.length === 0) break;

      for (const item of items) {
        rawItems.push(item);
        const t = item?.track || item;
        if (!t?.name) continue;
        tracks.push({
          title: String(t.name).trim(),
          artist: String(t.artists?.[0]?.name || fallbackArtist || '').trim(),
          durationSeconds: Number(t.duration_ms) > 1000 ? Math.round(Number(t.duration_ms) / 1000) : 0,
        });
        if (tracks.length >= maxTracks) break;
      }

      offset += items.length;
      if (!pageRes.data?.next || (totalExpected > 0 && offset >= totalExpected)) break;
    }

    return { name, tracks, total: totalExpected || tracks.length, rawItems };
  };

  // Paginate ALL tracks from any public Spotify playlist via Spotify's public web-player Pathfinder API (no login or API key needed!)
  const fetchAllSpotifyPublicPlaylistTracks = async (
    playlistId: string,
    accessToken: string,
    maxTracks = 5000
  ): Promise<{ tracks: { title: string; artist: string; durationSeconds: number }[]; totalCount: number; hitMaxCap: boolean }> => {
    const PATHFINDER_HASH = "19ff1327c29e99c208c86d7a9d8f1929cfdf3d3202a0ff4253c821f1901aa94d";
    const PAGE_SIZE = 250;
    const tracks: { title: string; artist: string; durationSeconds: number }[] = [];
    let offset = 0;
    let totalCount = 0;
    let rateLimitRetries = 0;

    while (tracks.length < maxTracks) {
      let pageRes;
      try {
        pageRes = await axios.get("https://api-partner.spotify.com/pathfinder/v1/query", {
          params: {
            operationName: "fetchPlaylistContents",
            variables: JSON.stringify({
              uri: `spotify:playlist:${playlistId}`,
              offset,
              limit: PAGE_SIZE,
              enableWatchFeedEntrypoint: false,
            }),
            extensions: JSON.stringify({
              persistedQuery: { version: 1, sha256Hash: PATHFINDER_HASH },
            }),
          },
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9",
          },
          timeout: 15000,
        });
        rateLimitRetries = 0;
      } catch (err: any) {
        if (err.response?.status === 429 && rateLimitRetries < 3) {
          rateLimitRetries++;
          const retryAfter = Math.min(5, Number(err.response.headers?.["retry-after"] || 1));
          await new Promise((r) => setTimeout(r, retryAfter * 1000));
          continue;
        }
        throw err;
      }

      if (pageRes.data?.errors?.length && !pageRes.data?.data?.playlistV2?.content) {
        throw new Error(pageRes.data.errors[0]?.message || "Pathfinder query failed");
      }

      const content = pageRes.data?.data?.playlistV2?.content;
      if (typeof content?.totalCount === "number" && content.totalCount > 0) {
        totalCount = content.totalCount;
      }
      const items = Array.isArray(content?.items) ? content.items : [];
      if (items.length === 0) break;

      for (const item of items) {
        const d = item?.itemV2?.data;
        if (!d?.name) continue;
        tracks.push({
          title: String(d.name).trim(),
          artist: String(d.artists?.items?.[0]?.profile?.name || "").trim(),
          durationSeconds: Number(d.trackDuration?.totalMilliseconds) > 1000
            ? Math.round(Number(d.trackDuration.totalMilliseconds) / 1000)
            : 0,
        });
        if (tracks.length >= maxTracks) break;
      }

      offset += items.length;
      if (totalCount > 0 && offset >= totalCount) break;
    }

    const hitMaxCap = totalCount > offset && tracks.length >= maxTracks;
    return { tracks, totalCount: totalCount || tracks.length, hitMaxCap };
  };

  // Free public Spotify link importer (supports 1,000–5,000+ songs with NO login or paid API needed!)
  app.get("/api/spotify/public", async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      return res.status(400).json({ error: "Spotify URL is required" });
    }
    const match = rawUrl.match(/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(playlist|album|track)\/([a-zA-Z0-9]+)/i);
    if (!match) {
      return res.status(400).json({ error: "Paste a valid Spotify playlist, album, or track link" });
    }
    const kind = match[1].toLowerCase() as 'playlist' | 'album' | 'track';
    const id = match[2];

    // 1. If the user is authenticated with Spotify, try official paginated API first (supports private/user playlists too)
    if ((kind === 'playlist' || kind === 'album') && req.cookies?.spotify_access_token) {
      try {
        const full = await fetchAllSpotifyPlaylistTracks(kind, id, req.cookies.spotify_access_token, 5000);
        if (full.tracks.length > 0) {
          console.log(`Spotify Public API (user token): Loaded ALL ${full.tracks.length}/${full.total} tracks for ${kind} ${id}`);
          return res.json({
            name: full.name,
            type: kind,
            tracks: full.tracks,
            total: full.total,
            truncated: full.total > full.tracks.length && full.tracks.length >= 5000,
            source: 'api',
          });
        }
      } catch (apiErr: any) {
        console.warn(`Spotify user-token fallback (${kind} ${id}):`, apiErr?.response?.status || apiErr?.message);
      }
    }

    // 2. Fetch public embed HTML once — gives us the name, anonymous session token, and initial up-to-100 trackList
    try {
      const embedUrl = `https://open.spotify.com/embed/${kind}/${id}`;
      const response = await axios.get(embedUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
        timeout: 10000,
      });

      const html = String(response.data || '');
      const dataMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
      if (!dataMatch) {
        return res.status(404).json({ error: "Could not read this Spotify link. Make sure the playlist is set to Public." });
      }

      const nextData = JSON.parse(dataMatch[1]);
      const entity = nextData?.props?.pageProps?.state?.data?.entity;
      if (!entity) {
        return res.status(404).json({ error: "Playlist appears to be private or unavailable." });
      }

      const name = String(entity.name || entity.title || 'Spotify Import').trim();
      const anonToken = String(nextData?.props?.pageProps?.state?.settings?.session?.accessToken || '');

      // 2a. For public playlists, paginate ALL tracks (up to 5,000) via Spotify's public Pathfinder API
      if (kind === 'playlist' && anonToken) {
        try {
          const full = await fetchAllSpotifyPublicPlaylistTracks(id, anonToken, 5000);
          if (full.tracks.length > 0) {
            console.log(`Spotify Pathfinder: Loaded ALL ${full.tracks.length}/${full.totalCount} tracks for playlist ${id}`);
            return res.json({
              name,
              type: kind,
              tracks: full.tracks,
              total: full.tracks.length,
              playlistTotal: full.totalCount,
              truncated: full.hitMaxCap,
              source: 'pathfinder',
            });
          }
        } catch (pfErr: any) {
          console.warn(`Spotify Pathfinder fallback (playlist ${id}):`, pfErr?.response?.status || pfErr?.message);
        }
      }

      // 2b. Fallback: try system token on official API for large playlists/albums
      if (kind === 'playlist' || kind === 'album') {
        try {
          const sysToken = await getSystemToken().catch(() => null);
          if (sysToken) {
            const full = await fetchAllSpotifyPlaylistTracks(kind, id, sysToken, 5000);
            if (full.tracks.length > 0) {
              console.log(`Spotify Public API (system token): Loaded ALL ${full.tracks.length}/${full.total} tracks for ${kind} ${id}`);
              return res.json({
                name: full.name || name,
                type: kind,
                tracks: full.tracks,
                total: full.total,
                truncated: full.total > full.tracks.length && full.tracks.length >= 5000,
                source: 'api',
              });
            }
          }
        } catch (sysErr: any) {
          console.warn(`Spotify system-token fallback (${kind} ${id}):`, sysErr?.response?.status || sysErr?.message);
        }
      }

      // 2c. Final fallback: embedded trackList (Spotify caps embed preview at 100 tracks)
      let tracks: { title: string; artist: string; durationSeconds: number }[] = [];

      if (kind === 'track') {
        const artist = Array.isArray(entity.artists)
          ? entity.artists.map((a: any) => a.name).filter(Boolean).join(', ')
          : String(entity.subtitle || '').replace(/\u00a0/g, ' ').trim();
        const durSec = Number(entity.duration) > 1000 ? Math.round(Number(entity.duration) / 1000) : 0;
        if (name) tracks = [{ title: name, artist, durationSeconds: durSec }];
      } else {
        const list = Array.isArray(entity.trackList) ? entity.trackList : [];
        const fallbackArtist = kind === 'album' ? String(entity.subtitle || '').replace(/\u00a0/g, ' ').trim() : '';
        tracks = list
          .map((t: any) => ({
            title: String(t.title || '').trim(),
            artist: String(t.subtitle || fallbackArtist || '')
              .replace(/\u00a0/g, ' ')
              .split(',')[0]
              .trim(),
            durationSeconds: Number(t.duration) > 1000 ? Math.round(Number(t.duration) / 1000) : 0,
          }))
          .filter((t: any) => t.title.length > 0);
      }

      if (tracks.length === 0) {
        return res.status(404).json({ error: "No tracks found. Make sure the Spotify playlist is public and not empty." });
      }

      const truncated = kind === 'playlist' && tracks.length >= 100;
      res.json({ name, type: kind, tracks, total: tracks.length, truncated, source: 'embed' });
    } catch (err: any) {
      console.error("Public Spotify fetch error:", err.message);
      res.status(502).json({ error: "Could not load that Spotify link. Make sure it is public, or export it as CSV." });
    }
  });

  // API route to get Spotify Playlists
  app.get("/api/spotify/playlists", async (req, res) => {
    const token = req.cookies.spotify_access_token;

    if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
      return res.status(500).json({ error: "Spotify keys are missing. Please add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to Settings → Secrets." });
    }

    if (!token) {
      return res.status(401).json({ error: "Not authenticated with Spotify" });
    }

    try {
      console.log("Spotify Fetch: Fetching playlists using Axios...");
      const response = await axios.get("https://api.spotify.com/v1/me/playlists", {
        params: { limit: 50 },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000
      });
      
      const data = response.data;
      console.log(`Spotify Fetch: Successfully loaded ${data.items?.length || 0} playlists`);
      res.json(data);
    } catch (err: any) {
      return handleSpotifyApiError(res, err, "Playlists", true);
    }
  });

  // API route to get a single Spotify Playlist by ID
  app.get("/api/spotify/playlists/:id", async (req, res) => {
    let token = req.cookies.spotify_access_token;
    const playlistId = req.params.id;

    try {
      if (!token) {
        console.log("Spotify: No user token, attempting system token for manual import...");
        token = await getSystemToken();
      }

      console.log(`Spotify Fetch: Fetching playlist ${playlistId} using Axios...`);
      const response = await axios.get(`https://api.spotify.com/v1/playlists/${playlistId}`, {
        headers: { Authorization: `Bearer ${token}` },
        timeout: 10000
      });
      
      res.json(response.data);
    } catch (err: any) {
      return handleSpotifyApiError(res, err, "Single Playlist", false);
    }
  });

  // API route to get ALL Spotify Tracks from a playlist (paginates past 100 automatically)
  app.get("/api/spotify/playlists/:id/tracks", async (req, res) => {
    let token = req.cookies.spotify_access_token;
    const playlistId = req.params.id;
    const { limit, offset } = req.query;
    const fetchAll = req.query.all !== 'false' && offset === undefined;

    try {
      if (!token) {
        token = await getSystemToken();
      }

      if (fetchAll) {
        const full = await fetchAllSpotifyPlaylistTracks('playlist', playlistId, token, 5000);
        console.log(`Spotify Fetch: Loaded ALL ${full.rawItems.length}/${full.total} tracks for playlist ${playlistId}`);
        return res.json({ items: full.rawItems, total: full.total, name: full.name });
      }

      const pageLimit = Math.min(100, Math.max(1, Number(limit || 100)));
      const pageOffset = Math.max(0, Number(offset || 0));
      console.log(`Spotify Fetch: Fetching tracks for playlist ${playlistId} (offset: ${pageOffset}, limit: ${pageLimit})...`);
      const response = await axios.get(`https://api.spotify.com/v1/playlists/${playlistId}/tracks`, {
        params: { limit: pageLimit, offset: pageOffset },
        headers: { Authorization: `Bearer ${token}` },
        timeout: 12000
      });
      
      const data = response.data;
      console.log(`Spotify Fetch: Successfully loaded ${data.items?.length || 0} tracks`);
      res.json(data);
    } catch (err: any) {
      return handleSpotifyApiError(res, err, "Tracks", false);
    }
  });

  const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
  const NON_SONG_TITLE_RE = /\b(mashups?|megamix(?:es)?|mega[\s-]?mix|year[\s-]?end|best of|best hits|top\s?\d+|playlists?|non[\s-]?stop|full album|compilations?|mixtapes?|podcasts?|interviews?|reactions?|reviews?|tutorials?|lessons?|behind the scenes|making of|trailers?|teasers?|documentary|full concert|full show|live stream|livestream|dj set|continuous mix|music mix|study mix|chill mix|sleep mix|workout mix|hits mix|party mix|tiktok songs|viral songs|radio hits|weekly hits|must[\s-]?listen|original song\s*20\d{2}|emotional\s+indie\s+pop\s+rock|type\s+beat|free\s+beat|instrumental\s+beat|lofi\s+beat|beats\s+to|medley|bootleg|nightcore|8d\s+audio|sped\s+up|slowed\s*[\+&]\s*reverb|karaoke\s+version|backing\s+track|guitar\s+lesson|drum\s+cover|piano\s+tutorial|unboxing|vlog|friday\s+night\s+funkin|fnf|hit\s+single\s+real|silly\s+billy|parody|ringtone|ambience|background\s+music|1\s?hour|2\s?hours?|3\s?hours?|10\s?hours?|120\+|100\+|150\+|88\s+pop|\d+\+\s*(?:pop\s*)?songs)\b/i;
  const NON_SONG_CHANNEL_RE = /\b(andywumusicland|andy\s?wu|mashups?|megamix|top\s?hits\s?vibes|revive\s+music|twilight\s+dream|nightcore|type\s+beats?|compilation|mixes|radio\s+hits|karaoke|lyrics?\s+channel|fan\s+page|fan\s+account|reaction|updates|daily\s+music|music\s+archive|dj\s+mix|latest\s+country|zj\s+liquid|mobayson)\b/i;

  const parseDurationSeconds = (v: any): number => {
    if (typeof v?.duration?.seconds === 'number' && v.duration.seconds > 0) return v.duration.seconds;
    if (typeof v?.seconds === 'number' && v.seconds > 0) return v.seconds;
    const ts = v?.duration?.timestamp || v?.timestamp || '';
    if (typeof ts === 'string' && ts.includes(':')) {
      const parts = ts.split(':').map(Number);
      if (parts.every(n => !Number.isNaN(n))) {
        return parts.reduce((acc, p) => acc * 60 + p, 0);
      }
    }
    return 0;
  };

  const isRealSongVideo = (v: any, allowLong = false): boolean => {
    if (!v || typeof v.videoId !== 'string' || !YOUTUBE_VIDEO_ID_RE.test(v.videoId.trim())) return false;
    const title = String(v.title || '');
    const authorName = String(v.author?.name || '');
    const lower = title.toLowerCase();
    if (v.live || lower.includes('live now') || lower.includes('streaming now')) return false;
    if (NON_SONG_TITLE_RE.test(title)) return false;
    if (NON_SONG_CHANNEL_RE.test(authorName)) return false;
    // Reject obvious mashup "Song A x Song B" titles
    if (/\s+x\s+.*(mashup|mix|edit)/i.test(title)) return false;
    // Reject spam titles with bracketed "[free]"
    if (/^\s*\[free\]/i.test(title)) return false;
    const secs = parseDurationSeconds(v);
    if (secs > 0) {
      if (secs < 75) return false; // skip Shorts / teasers / intros
      if (!allowLong && secs > 420) return false; // skip >7 min mixes/albums/concerts
      if (allowLong && secs > 660) return false;
    }
    return true;
  };

  const formatVideoItem = (v: any, fallbackAuthor = 'Unknown') => {
    const id = v.videoId.trim();
    const rawThumb = String(v.thumbnail || '');
    const safeThumb = rawThumb && !rawThumb.includes('no_thumbnail') ? rawThumb : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    return {
      type: 'video',
      id,
      title: String(v.title || '').trim(),
      thumbnail: safeThumb,
      uploaderName: String(v.author?.name || fallbackAuthor).trim(),
      duration: v.duration?.timestamp || '',
      durationSeconds: parseDurationSeconds(v),
    };
  };

  // Helper to clean YouTube titles for accurate lyrics matching
  const parseTrackMeta = (rawTitle: string, rawArtist: string) => {
    let artist = String(rawArtist || '')
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/\bVEVO\b/gi, '')
      .replace(/\bOfficial\b/gi, '')
      .trim();

    let title = String(rawTitle || '')
      .replace(/\[[^\]]*(official|video|audio|lyric|lyrics|hd|4k|hq|visualizer|mv|remaster|explicit|clean|prod|music)[^\]]*\]/gi, '')
      .replace(/\([^\)]*(official|video|audio|lyric|lyrics|hd|4k|hq|visualizer|mv|remaster|explicit|clean|prod|music|feat\.?|ft\.?)[^\)]*\)/gi, '')
      .replace(/\|.*$/, '')
      .replace(/\s*-\s*official.*$/i, '')
      .replace(/\s*(feat\.?|ft\.?)\s+[^-|•]+/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Split "Artist - Title" when present in YouTube title
    const dashMatch = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dashMatch) {
      const left = dashMatch[1].trim();
      const right = dashMatch[2].trim();
      if (left.length > 0 && left.length < 48 && right.length > 0) {
        artist = left.replace(/\s*(feat\.?|ft\.?)\s+.*$/i, '').trim();
        title = right;
      }
    }

    title = title.replace(/^["'“”]+|["'“”]+$/g, '').trim();
    return { artist, title };
  };

  const parseLrc = (lrc: string): { time: number; text: string }[] => {
    const lines: { time: number; text: string }[] = [];
    if (!lrc) return lines;
    for (const raw of lrc.split('\n')) {
      const match = raw.match(/^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/);
      if (!match) continue;
      const mins = Number(match[1]);
      const secs = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
      const time = mins * 60 + secs + frac;
      const text = match[4].trim();
      if (text) lines.push({ time, text });
    }
    return lines;
  };

  const lyricsCache = new Map<string, any>();

  // Real synced lyrics endpoint (LRCLIB primary + lyrics.ovh fallback)
  app.get("/api/lyrics", async (req, res) => {
    const rawTitle = String(req.query.title || '').trim();
    const rawArtist = String(req.query.artist || '').trim();
    const durationParam = Number(req.query.duration || 0);
    if (!rawTitle) {
      return res.status(400).json({ error: "Track title is required" });
    }

    const { artist, title } = parseTrackMeta(rawTitle, rawArtist);
    const cacheKey = `${artist.toLowerCase()}::${title.toLowerCase()}::${Math.round(durationParam / 10)}`;
    if (lyricsCache.has(cacheKey)) {
      return res.json(lyricsCache.get(cacheKey));
    }

    const headers = { 'User-Agent': 'TuneTrail/1.0 (https://tunetrail.app)' };
    const formatLrclibHit = (hit: any) => ({
      found: true,
      synced: hit.syncedLyrics ? parseLrc(hit.syncedLyrics) : [],
      plain: hit.plainLyrics || null,
      instrumental: !!hit.instrumental,
      trackName: hit.trackName || title,
      artistName: hit.artistName || artist,
      albumName: hit.albumName || null,
      source: 'LRCLIB',
    });

    try {
      // 1. Exact get if we have artist & title
      if (artist && title) {
        try {
          const params: Record<string, any> = { track_name: title, artist_name: artist };
          if (durationParam >= 60 && durationParam <= 600) params.duration = Math.round(durationParam);
          const getRes = await axios.get('https://lrclib.net/api/get', { params, headers, timeout: 6000 });
          if (getRes.data && (getRes.data.syncedLyrics || getRes.data.plainLyrics || getRes.data.instrumental)) {
            const payload = formatLrclibHit(getRes.data);
            lyricsCache.set(cacheKey, payload);
            return res.json(payload);
          }
        } catch (_) {
          // fall through to search
        }
      }

      // 2. Fuzzy search attempts on LRCLIB
      const queries = Array.from(new Set([
        artist && title ? `${artist} ${title}` : '',
        title,
        rawTitle.replace(/\(.*?\)|\[.*?\]/g, '').trim(),
      ].filter(q => q.length >= 2)));

      for (const q of queries) {
        try {
          const searchRes = await axios.get('https://lrclib.net/api/search', {
            params: { q },
            headers,
            timeout: 6000,
          });
          const hits = Array.isArray(searchRes.data) ? searchRes.data : [];
          const withLyrics = hits.filter((h: any) => h.syncedLyrics || h.plainLyrics);
          if (withLyrics.length > 0) {
            // Prefer synced lyrics and close duration match
            withLyrics.sort((a: any, b: any) => {
              const aSync = a.syncedLyrics ? 1 : 0;
              const bSync = b.syncedLyrics ? 1 : 0;
              if (aSync !== bSync) return bSync - aSync;
              if (durationParam > 0 && a.duration && b.duration) {
                return Math.abs(a.duration - durationParam) - Math.abs(b.duration - durationParam);
              }
              return 0;
            });
            const payload = formatLrclibHit(withLyrics[0]);
            lyricsCache.set(cacheKey, payload);
            return res.json(payload);
          }
        } catch (_) {
          // continue to next query
        }
      }

      // 3. Fallback to lyrics.ovh (plain lyrics)
      if (artist && title) {
        try {
          const ovhRes = await axios.get(
            `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
            { timeout: 6000 }
          );
          if (ovhRes.data?.lyrics) {
            const payload = {
              found: true,
              synced: [],
              plain: String(ovhRes.data.lyrics).trim(),
              instrumental: false,
              trackName: title,
              artistName: artist,
              albumName: null,
              source: 'Lyrics.ovh',
            };
            lyricsCache.set(cacheKey, payload);
            return res.json(payload);
          }
        } catch (_) {
          // not found
        }
      }

      const empty = { found: false, synced: [], plain: null, instrumental: false, trackName: title, artistName: artist, source: null };
      if (lyricsCache.size > 300) lyricsCache.clear();
      lyricsCache.set(cacheKey, empty);
      return res.json(empty);
    } catch (err) {
      return res.json({ found: false, synced: [], plain: null, instrumental: false, trackName: title, artistName: artist, source: null });
    }
  });

  // Search multiple lyric candidates for manual override
  app.get("/api/lyrics/search", async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ items: [] });
    try {
      const searchRes = await axios.get('https://lrclib.net/api/search', {
        params: { q },
        headers: { 'User-Agent': 'TuneTrail/1.0 (https://tunetrail.app)' },
        timeout: 6000,
      });
      const hits = Array.isArray(searchRes.data) ? searchRes.data : [];
      const items = hits
        .filter((h: any) => h.syncedLyrics || h.plainLyrics)
        .slice(0, 8)
        .map((h: any) => ({
          id: h.id,
          trackName: h.trackName,
          artistName: h.artistName,
          albumName: h.albumName || null,
          duration: h.duration || 0,
          hasSynced: !!h.syncedLyrics,
          synced: h.syncedLyrics ? parseLrc(h.syncedLyrics) : [],
          plain: h.plainLyrics || null,
          source: 'LRCLIB',
        }));
      return res.json({ items });
    } catch (err) {
      return res.json({ items: [] });
    }
  });

  // Lightweight TTL cache & in-flight deduplication for /api/search
  const searchCache = new Map<string, { items: any[]; expiresAt: number }>();
  const searchInFlight = new Map<string, Promise<any[]>>();

  // API route to proxy the search request (strictly songs only)
  app.get("/api/search", async (req, res) => {
    const query = String(req.query.q || '').trim();
    const artist = String(req.query.artist || '').trim();
    
    if (!query) {
      return res.status(400).json({ error: "Query parameter 'q' is required" });
    }

    const cacheKey = `${artist.toLowerCase()}::${query.toLowerCase()}`;
    const cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ items: cached.items });
    }
    
    try {
      let pending = searchInFlight.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const fullQuery = artist ? `${artist} ${query} audio` : query;
          console.log(`YouTube Search: Searching for "${fullQuery}"...`);
          const searchResults = await ytSearch(fullQuery);
          
          let videos = (searchResults.videos || []).filter((v: any) => isRealSongVideo(v, false));
          if (videos.length === 0) {
            videos = (searchResults.videos || []).filter((v: any) => isRealSongVideo(v, true));
          }
          
          videos = videos.sort((a: any, b: any) => {
            const aTitle = String(a.title || '').toLowerCase();
            const bTitle = String(b.title || '').toLowerCase();
            const aAuthor = String(a.author?.name || '').toLowerCase();
            const bAuthor = String(b.author?.name || '').toLowerCase();

            if (artist) {
              const lowerArtist = artist.toLowerCase();
              const aMatch = aAuthor.includes(lowerArtist) || aTitle.includes(lowerArtist);
              const bMatch = bAuthor.includes(lowerArtist) || bTitle.includes(lowerArtist);
              if (aMatch && !bMatch) return -1;
              if (!aMatch && bMatch) return 1;
            }

            const aIsTopic = aAuthor.includes('topic');
            const bIsTopic = bAuthor.includes('topic');
            if (aIsTopic && !bIsTopic) return -1;
            if (!aIsTopic && bIsTopic) return 1;

            const aIsAudio = aTitle.includes('audio') || aTitle.includes('lyric');
            const bIsAudio = bTitle.includes('audio') || bTitle.includes('lyric');
            if (aIsAudio && !bIsAudio) return -1;
            if (!aIsAudio && bIsAudio) return 1;

            const aIsVevo = aAuthor.includes('vevo');
            const bIsVevo = bAuthor.includes('vevo');
            if (aIsVevo && !bIsVevo) return 1;
            if (!aIsVevo && bIsVevo) return -1;

            return 0;
          });

          const rawPlaylists = searchResults.playlists || [];
          const albumRe = /\b(album|ep|deluxe|edition|lp)\b/i;
          const albums = rawPlaylists
            .filter((p: any) => albumRe.test(String(p.title || '')) || p.author?.name?.includes('Topic'))
            .slice(0, 14)
            .map((p: any) => ({
              type: 'album',
              id: p.listId,
              title: String(p.title || '').replace(/^Album\s*-\s*/i, '').trim(),
              thumbnail: p.thumbnail || '',
              uploaderName: String(p.author?.name || 'Album').replace(/\s*-\s*Topic$/i, '').trim(),
              duration: p.videoCount ? `${p.videoCount} tracks` : '',
            }));

          // Pull a second related page/query when YouTube returns fewer than 26 songs so search feels deep & rich
          let mergedVideos = [...videos];
          if (mergedVideos.length < 26 && !artist) {
            try {
              const extraRes = await ytSearch(`${fullQuery} song`);
              const existingIds = new Set(mergedVideos.map((v: any) => v.videoId));
              for (const v of (extraRes.videos || [])) {
                if (!isRealSongVideo(v, false)) continue;
                if (existingIds.has(v.videoId)) continue;
                existingIds.add(v.videoId);
                mergedVideos.push(v);
              }
            } catch {}
          }

          return [
            ...mergedVideos.slice(0, 42).map((v: any) => formatVideoItem(v)),
            ...(searchResults.channels || []).slice(0, 12).map((c: any) => ({ type: 'channel', id: c.channelId, title: c.name, thumbnail: c.thumbnail, uploaderName: c.name, duration: '' })),
            ...albums,
            ...rawPlaylists.slice(0, 14).map((p: any) => ({ type: 'playlist', id: p.listId, title: p.title, thumbnail: p.thumbnail, uploaderName: p.author?.name || 'Playlist', duration: p.videoCount ? `${p.videoCount} tracks` : '' }))
          ];
        })();
        searchInFlight.set(cacheKey, pending);
      }

      const items = await pending;
      searchInFlight.delete(cacheKey);
      if (searchCache.size > 150) searchCache.clear();
      searchCache.set(cacheKey, { items, expiresAt: Date.now() + 90_000 });
      res.json({ items });
    } catch (err) {
      searchInFlight.delete(cacheKey);
      console.error("yt-search error:", err);
      res.json({ items: [] });
    }
  });

  // Helper to deduplicate and enforce artist diversity
  const normKey = (s: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/\s*-\s*topic$/i, '')
      .replace(/\bvevo\b/gi, '')
      .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  const shuffleArray = <T,>(arr: T[]): T[] => {
    const out = [...arr];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };

  const diversifySongs = (
    rawVideos: any[],
    options: {
      maxPerArtist?: number;
      limit?: number;
      excludeIds?: Set<string>;
      avoidArtists?: Set<string>;
      avoidTitleKeywords?: string[];
      allowLong?: boolean;
    } = {}
  ) => {
    const maxPerArtist = options.maxPerArtist ?? 1;
    const limit = options.limit ?? 12;
    const excludeIds = options.excludeIds || new Set<string>();
    const avoidArtists = options.avoidArtists || new Set<string>();
    const avoidTitleKeywords = options.avoidTitleKeywords || [];

    const seenIds = new Set<string>();
    const seenTitles = new Set<string>();
    const artistCounts = new Map<string, number>();
    const channelCounts = new Map<string, number>();
    const picked: any[] = [];
    const overflow: any[] = [];

    // Prefer Topic / Official audio tracks over random re-uploads
    const rankedVideos = [...rawVideos].sort((a: any, b: any) => {
      const scoreVideo = (v: any) => {
        const auth = String(v?.author?.name || '').toLowerCase();
        const title = String(v?.title || '').toLowerCase();
        let s = 0;
        if (auth.includes('- topic') || auth.endsWith('topic')) s += 4;
        if (title.includes('official audio')) s += 3;
        else if (title.includes('official video') || title.includes('official music video')) s += 2;
        else if (title.includes('lyric')) s += 1;
        return s;
      };
      return scoreVideo(b) - scoreVideo(a);
    });

    for (const v of rankedVideos) {
      if (!isRealSongVideo(v, options.allowLong)) continue;
      const id = v.videoId.trim();
      if (excludeIds.has(id) || seenIds.has(id)) continue;

      const formatted = formatVideoItem(v);
      const cleanAuth = formatted.uploaderName.replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').trim();
      const dashParts = formatted.title.split(/\s+[-–—]\s+/);
      let artistGuess = dashParts.length >= 2 && dashParts[0].length <= 40 ? dashParts[0] : cleanAuth;
      let titleGuess = dashParts.length >= 2 && dashParts[0].length <= 40 ? dashParts.slice(1).join(' - ') : formatted.title;

      // If the uploader name matches the second side of "Title - Artist", swap so artist deduplication works accurately
      const cleanAuthNorm = normKey(cleanAuth);
      if (dashParts.length >= 2 && cleanAuthNorm && normKey(dashParts[1]).includes(cleanAuthNorm)) {
        artistGuess = dashParts[1];
        titleGuess = dashParts[0];
      }

      const normFullTitle = normKey(formatted.title);
      if (avoidTitleKeywords.length > 0 && avoidTitleKeywords.some((kw) => kw && normFullTitle.includes(kw))) {
        continue;
      }

      const aKey = normKey(artistGuess) || 'unknown';
      const cKey = cleanAuthNorm || aKey;
      const tKey = `${normKey(titleGuess)}::${aKey}`;
      if (seenTitles.has(tKey)) continue;

      seenIds.add(id);
      seenTitles.add(tKey);

      const aCount = artistCounts.get(aKey) || 0;
      const cCount = channelCounts.get(cKey) || 0;
      const isAvoided =
        avoidArtists.has(aKey) ||
        (cleanAuthNorm !== '' && avoidArtists.has(cleanAuthNorm)) ||
        Array.from(avoidArtists).some((a) => a.length >= 4 && normFullTitle.includes(a));

      if (!isAvoided && aCount < maxPerArtist && cCount < maxPerArtist) {
        artistCounts.set(aKey, aCount + 1);
        channelCounts.set(cKey, cCount + 1);
        picked.push(formatted);
      } else if (!isAvoided) {
        overflow.push({ formatted, aKey, cKey });
      }
      if (picked.length >= limit) break;
    }

    // Gently backfill if we didn't have enough strictly unique artists (still excluding avoided artists/titles)
    if (picked.length < Math.min(limit, 8)) {
      for (const item of overflow) {
        if (picked.length >= limit) break;
        const aCount = artistCounts.get(item.aKey) || 0;
        const cCount = channelCounts.get(item.cKey) || 0;
        if (aCount < 2 && cCount < 2) {
          artistCounts.set(item.aKey, aCount + 1);
          channelCounts.set(item.cKey, cCount + 1);
          picked.push(item.formatted);
        }
      }
    }

    return picked.slice(0, limit);
  };

  // Curated related artist map for instant ultra-accurate taste expansion
  const RELATED_ARTISTS: Record<string, string[]> = {
    'morgan wallen': ['Luke Combs', 'Zach Bryan', 'Bailey Zimmerman', 'Hardy', 'Jelly Roll', 'Kane Brown', 'Riley Green', 'Chris Stapleton'],
    'luke combs': ['Morgan Wallen', 'Zach Bryan', 'Chris Stapleton', 'Cody Johnson', 'Riley Green', 'Tyler Childers'],
    'zach bryan': ['Tyler Childers', 'Noah Kahan', 'Turnpike Troubadours', 'Morgan Wallen', 'Chris Stapleton', 'Sturgill Simpson'],
    'taylor swift': ['Gracie Abrams', 'Olivia Rodrigo', 'Sabrina Carpenter', 'Lana Del Rey', 'Lorde', 'Phoebe Bridgers'],
    'sabrina carpenter': ['Chappell Roan', 'Olivia Rodrigo', 'Tate McRae', 'Dua Lipa', 'Ariana Grande', 'Gracie Abrams'],
    'the weeknd': ['Frank Ocean', 'Brent Faiyaz', 'SZA', 'Travis Scott', 'Metro Boomin', 'Daniel Caesar'],
    'drake': ['Kendrick Lamar', 'Travis Scott', 'J. Cole', 'Future', '21 Savage', 'Bryson Tiller'],
    'kendrick lamar': ['J. Cole', 'Tyler, The Creator', 'Baby Keem', 'Denzel Curry', 'Schoolboy Q', 'Isaiah Rashad'],
    'billie eilish': ['Lorde', 'Olivia Rodrigo', 'Clairo', 'Gracie Abrams', 'Lana Del Rey', 'Finneas'],
    'sza': ['Summer Walker', 'Brent Faiyaz', 'Kehlani', 'Frank Ocean', 'Daniel Caesar', 'Ariana Grande'],
    'post malone': ['Khalid', 'Swae Lee', 'The Kid LAROI', 'Travis Scott', 'Jelly Roll', 'Noah Kahan'],
    'noah kahan': ['Zach Bryan', 'Hozier', 'Vance Joy', 'The Lumineers', 'Mt. Joy', 'Phoebe Bridgers'],
    'bad bunny': ['Feid', 'Rauw Alejandro', 'Karol G', 'J Balvin', 'Myke Towers', 'Peso Pluma'],
    'travis scott': ['Future', 'Don Toliver', 'Playboi Carti', 'Metro Boomin', 'Kid Cudi', 'Drake'],
  };

  // Fast cached artist search (for Taste Picker)
  const artistSearchCache = new Map<string, { items: { name: string; thumbnail: string }[]; expiresAt: number }>();
  app.get("/api/artist/search", async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ items: [] });
    const cacheKey = q.toLowerCase();
    const cached = artistSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ items: cached.items });
    }
    try {
      const results = await ytSearch(`${q} music artist`);
      const seen = new Set<string>();
      const items: { name: string; thumbnail: string }[] = [];
      for (const c of (results.channels || [])) {
        const clean = String(c.name || '').replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').replace(/\bOfficial\b/gi, '').trim();
        const k = clean.toLowerCase();
        if (!clean || seen.has(k) || NON_SONG_CHANNEL_RE.test(k) || /\b(fan\s*page|fan\s*account|lyrics?|reaction|updates|daily|news|archive)\b/i.test(k)) continue;
        seen.add(k);
        items.push({ name: clean, thumbnail: c.thumbnail || '' });
        if (items.length >= 12) break;
      }
      if (items.length < 6) {
        for (const v of (results.videos || [])) {
          const clean = String(v.author?.name || '').replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').trim();
          const k = clean.toLowerCase();
          if (!clean || seen.has(k) || NON_SONG_CHANNEL_RE.test(k) || /vevo|records|music|lyrics|mashup|fan\s*page/i.test(k)) continue;
          seen.add(k);
          items.push({ name: clean, thumbnail: v.thumbnail || '' });
          if (items.length >= 12) break;
        }
      }
      if (artistSearchCache.size > 200) artistSearchCache.clear();
      artistSearchCache.set(cacheKey, { items, expiresAt: Date.now() + 10 * 60 * 1000 });
      res.json({ items });
    } catch {
      res.json({ items: [] });
    }
  });

  const formatUniqueAlbums = (playlists: any[], fallbackUploader = 'Album', limit = 12) => {
    const seenTitles = new Set<string>();
    const out: any[] = [];
    for (const p of playlists || []) {
      const rawTitle = String(p.title || '').trim();
      if (!rawTitle || /^mix\s*[-–—]/i.test(rawTitle) || /\b(radio|playlist|top\s?\d+|best of|megamix|mashup)\b/i.test(rawTitle)) continue;
      const title = rawTitle.replace(/^Album\s*-\s*/i, '').trim();
      const key = normKey(title);
      if (!key || seenTitles.has(key)) continue;
      seenTitles.add(key);
      out.push({
        type: 'album',
        id: p.listId,
        title,
        thumbnail: p.thumbnail || '',
        uploaderName: fallbackUploader === 'Album'
          ? String(p.author?.name || 'Album').replace(/\s*-\s*Topic$/i, '').trim()
          : fallbackUploader,
        duration: p.videoCount ? `${p.videoCount} tracks` : '',
      });
      if (out.length >= limit) break;
    }
    return out;
  };

  // Search albums specifically
  app.get("/api/albums", async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json({ items: [] });
    try {
      const results = await ytSearch(`${q} full album`);
      const items = formatUniqueAlbums(results.playlists || [], 'Album', 12);
      res.json({ items });
    } catch {
      res.json({ items: [] });
    }
  });

  const GENRE_SEED_ARTISTS: Record<string, string[]> = {
    trending: ['Sabrina Carpenter', 'Kendrick Lamar', 'Morgan Wallen', 'SZA', 'Benson Boone', 'Chappell Roan', 'Billie Eilish', 'Travis Scott', 'Teddy Swims', 'Bruno Mars'],
    country: ['Morgan Wallen', 'Zach Bryan', 'Luke Combs', 'Chris Stapleton', 'Ella Langley', 'Riley Green', 'Cody Johnson', 'Bailey Zimmerman', 'Kacey Musgraves', 'Tyler Childers'],
    pop: ['Sabrina Carpenter', 'Chappell Roan', 'Dua Lipa', 'Olivia Rodrigo', 'Gracie Abrams', 'Billie Eilish', 'Tate McRae', 'Ariana Grande', 'Bruno Mars', 'Taylor Swift'],
    'hip-hop': ['Kendrick Lamar', 'Travis Scott', 'J. Cole', 'Future', 'Drake', 'Don Toliver', 'Tyler, The Creator', 'Metro Boomin', '21 Savage', 'BigXthaPlug'],
    indie: ['Noah Kahan', 'Hozier', 'Clairo', 'Phoebe Bridgers', 'The Lumineers', 'Mt. Joy', 'Vance Joy', 'Tame Impala', 'Beabadoobee', 'Cigarettes After Sex'],
    rock: ['Foo Fighters', 'Arctic Monkeys', 'Green Day', 'Linkin Park', 'Paramore', 'Cage The Elephant', 'The Killers', 'Blink-182', 'Queens of the Stone Age', 'Red Hot Chili Peppers'],
    'r&b': ['SZA', 'The Weeknd', 'Brent Faiyaz', 'Frank Ocean', 'Daniel Caesar', 'Summer Walker', 'Kehlani', 'Bryson Tiller', 'Victoria Monet', 'Giveon'],
  };

  const discoverCache = new Map<string, { items: any[]; expiresAt: number }>();
  const discoverInFlight = new Map<string, Promise<any[]>>();

  // Diverse category discovery backed by real artists (never compilation playlists or FNF covers)
  app.get("/api/discover", async (req, res) => {
    const category = String(req.query.category || 'Trending').trim().toLowerCase();
    const cached = discoverCache.get(category);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ items: cached.items });
    }
    try {
      let pending = discoverInFlight.get(category);
      if (!pending) {
        pending = (async () => {
          const pool = GENRE_SEED_ARTISTS[category] || GENRE_SEED_ARTISTS.trending;
          const picks = shuffleArray(pool).slice(0, 8);
          const settled = await Promise.allSettled(picks.map((a) => ytSearch(`${a} official audio`)));
          const rawPool: any[] = [];
          for (const s of settled) {
            if (s.status === 'fulfilled' && s.value?.videos) {
              rawPool.push(...s.value.videos.slice(0, 6));
            }
          }
          return diversifySongs(shuffleArray(rawPool), { maxPerArtist: 2, limit: 12 });
        })();
        discoverInFlight.set(category, pending);
      }
      const items = await pending;
      discoverInFlight.delete(category);
      if (discoverCache.size > 40) discoverCache.clear();
      discoverCache.set(category, { items, expiresAt: Date.now() + 120_000 });
      res.json({ items });
    } catch (err) {
      discoverInFlight.delete(category);
      console.error('Discover error:', err);
      res.json({ items: [] });
    }
  });

  // Built-in Spotify-style curated playlists (25 real, diverse studio songs each!)
  const CURATED_PLAYLISTS: {
    slug: string;
    title: string;
    subtitle: string;
    gradient: string;
    artists: string[];
  }[] = [
    {
      slug: 'country-roads',
      title: 'Country Roads',
      subtitle: 'Morgan Wallen, Zach Bryan, Luke Combs, Chris Stapleton & more',
      gradient: 'linear-gradient(135deg, #E08A30 0%, #6E3212 58%, #1C120C 100%)',
      artists: ['Morgan Wallen', 'Zach Bryan', 'Luke Combs', 'Chris Stapleton', 'Riley Green', 'Cody Johnson', 'Bailey Zimmerman', 'HARDY', 'Jelly Roll', 'Tyler Childers', 'Ella Langley', 'Kane Brown', 'Kacey Musgraves'],
    },
    {
      slug: 'todays-top-hits',
      title: "Today's Top Hits",
      subtitle: 'Sabrina Carpenter, Kendrick Lamar, SZA, Bruno Mars & more',
      gradient: 'linear-gradient(135deg, #C85B45 0%, #5B231C 58%, #180E0C 100%)',
      artists: ['Sabrina Carpenter', 'Kendrick Lamar', 'SZA', 'Bruno Mars', 'Billie Eilish', 'Chappell Roan', 'Benson Boone', 'Teddy Swims', 'Morgan Wallen', 'Travis Scott', 'Dua Lipa', 'Gracie Abrams'],
    },
    {
      slug: 'backyard-acoustic',
      title: 'Backyard Acoustic',
      subtitle: 'Noah Kahan, Hozier, Tyler Childers, Vance Joy & more',
      gradient: 'linear-gradient(135deg, #D9A243 0%, #7C4E18 58%, #1B130B 100%)',
      artists: ['Noah Kahan', 'Hozier', 'Tyler Childers', 'Vance Joy', 'The Lumineers', 'Mt. Joy', 'Phoebe Bridgers', 'Clairo', 'Chris Stapleton', 'Zach Bryan', 'Kacey Musgraves', 'Beabadoobee'],
    },
    {
      slug: 'late-night-rnb',
      title: 'Late Night R&B',
      subtitle: 'SZA, The Weeknd, Frank Ocean, Brent Faiyaz & more',
      gradient: 'linear-gradient(135deg, #8C6AB0 0%, #3A274F 58%, #140E1A 100%)',
      artists: ['SZA', 'The Weeknd', 'Frank Ocean', 'Brent Faiyaz', 'Daniel Caesar', 'Summer Walker', 'Kehlani', 'Bryson Tiller', 'Giveon', 'Victoria Monet', 'Ariana Grande'],
    },
    {
      slug: 'rap-heat',
      title: 'Hip-Hop Trail',
      subtitle: 'Kendrick Lamar, Travis Scott, J. Cole, Future & more',
      gradient: 'linear-gradient(135deg, #8F4426 0%, #3E1D11 58%, #120B08 100%)',
      artists: ['Kendrick Lamar', 'Travis Scott', 'J. Cole', 'Future', 'Drake', 'Don Toliver', 'Tyler, The Creator', 'Metro Boomin', '21 Savage', 'BigXthaPlug', 'Post Malone'],
    },
    {
      slug: 'indie-trail',
      title: 'Indie Trail',
      subtitle: 'Clairo, Tame Impala, Arctic Monkeys, Beabadoobee & more',
      gradient: 'linear-gradient(135deg, #3D8F66 0%, #1B4230 60%, #0D1611 100%)',
      artists: ['Clairo', 'Tame Impala', 'Arctic Monkeys', 'Beabadoobee', 'Cigarettes After Sex', 'Phoebe Bridgers', 'Noah Kahan', 'Hozier', 'Mt. Joy', 'The Lumineers', 'Cage The Elephant'],
    },
    {
      slug: 'open-road-rock',
      title: 'Open Road Rock',
      subtitle: 'Foo Fighters, Linkin Park, The Killers, Paramore & more',
      gradient: 'linear-gradient(135deg, #4B6E94 0%, #1F2E40 60%, #0E1218 100%)',
      artists: ['Foo Fighters', 'Linkin Park', 'The Killers', 'Paramore', 'Green Day', 'Red Hot Chili Peppers', 'Blink-182', 'Arctic Monkeys', 'Queens of the Stone Age', 'Cage The Elephant'],
    },
    {
      slug: 'golden-hour-pop',
      title: 'Golden Hour Pop',
      subtitle: 'Dua Lipa, Olivia Rodrigo, Tate McRae, Taylor Swift & more',
      gradient: 'linear-gradient(135deg, #D98E4A 0%, #6D3D1A 58%, #1A100B 100%)',
      artists: ['Dua Lipa', 'Olivia Rodrigo', 'Tate McRae', 'Taylor Swift', 'Sabrina Carpenter', 'Gracie Abrams', 'Chappell Roan', 'Billie Eilish', 'Ariana Grande', 'Bruno Mars'],
    },
  ];

  const curatedCache = new Map<string, { songs: any[]; expiresAt: number }>();

  app.get("/api/curated-playlists", (_req, res) => {
    res.json({
      items: CURATED_PLAYLISTS.map(({ slug, title, subtitle, gradient }) => {
        const cached = curatedCache.get(slug);
        return {
          slug,
          title,
          subtitle,
          gradient,
          songCount: 25,
          previewArt: cached ? cached.songs.slice(0, 4).map((s) => s.thumbnail).filter(Boolean) : [],
        };
      }),
    });
  });

  app.get("/api/curated-playlist/:slug", async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const def = CURATED_PLAYLISTS.find((p) => p.slug === slug);
    if (!def) return res.status(404).json({ error: "Playlist not found" });

    const cached = curatedCache.get(slug);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ slug: def.slug, title: def.title, subtitle: def.subtitle, gradient: def.gradient, songs: cached.songs });
    }

    try {
      const picks = shuffleArray(def.artists).slice(0, 11);
      const settled = await Promise.allSettled(picks.map((a) => ytSearch(`${a} official audio`)));
      const rawPool: any[] = [];
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value?.videos) {
          rawPool.push(...s.value.videos.slice(0, 8));
        }
      }
      const songs = diversifySongs(shuffleArray(rawPool), { maxPerArtist: 3, limit: 25 });
      if (songs.length > 0) {
        curatedCache.set(slug, { songs, expiresAt: Date.now() + 10 * 60 * 1000 });
      }
      res.json({ slug: def.slug, title: def.title, subtitle: def.subtitle, gradient: def.gradient, songs });
    } catch (err) {
      console.error('Curated playlist error:', err);
      res.json({ slug: def.slug, title: def.title, subtitle: def.subtitle, gradient: def.gradient, songs: [] });
    }
  });

  // Diverse personalized recommendations (NEVER all one artist, NEVER mashups/megamixes!)
  app.get("/api/recommendations", async (req, res) => {
    try {
      const artistsParam = String(req.query.artists || '')
        .split(',')
        .map(s => s.trim())
        .filter(s => s.length > 0 && !NON_SONG_CHANNEL_RE.test(s) && !NON_SONG_TITLE_RE.test(s));
      const genresParam = String(req.query.genres || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      const excludeIds = new Set(String(req.query.excludeIds || '').split(',').map(s => s.trim()).filter(Boolean));
      const limit = Math.min(24, Math.max(6, Number(req.query.limit || 12)));

      const queryArtists = new Set<string>();
      const seedArtistsShuffled = shuffleArray(artistsParam).slice(0, 4);

      for (const a of seedArtistsShuffled) {
        const lower = a.toLowerCase();
        const related = RELATED_ARTISTS[lower];
        if (related && related.length > 0) {
          const takeCount = seedArtistsShuffled.length === 1 ? 8 : 4;
          for (const r of shuffleArray(related).slice(0, takeCount)) {
            queryArtists.add(r);
          }
        } else {
          queryArtists.add(a);
        }
      }

      for (const g of shuffleArray(genresParam).slice(0, 3)) {
        const genrePool = GENRE_SEED_ARTISTS[g] || [];
        for (const ga of shuffleArray(genrePool).slice(0, 3)) {
          queryArtists.add(ga);
        }
      }

      // Ensure we always have enough diverse real artists (no generic spam queries)
      if (queryArtists.size < 6) {
        const fallbackPool = shuffleArray(GENRE_SEED_ARTISTS.trending);
        for (const fa of fallbackPool) {
          if (queryArtists.size >= 8) break;
          queryArtists.add(fa);
        }
      }

      const selectedArtists = shuffleArray(Array.from(queryArtists)).slice(0, 7);
      const queries = selectedArtists.map((a) => `${a} official audio`);

      const settled = await Promise.allSettled(queries.map(q => ytSearch(q)));
      const rawPool: any[] = [];
      for (const resItem of settled) {
        if (resItem.status === 'fulfilled' && resItem.value?.videos) {
          rawPool.push(...resItem.value.videos.slice(0, 8));
        }
      }

      const items = diversifySongs(shuffleArray(rawPool), { maxPerArtist: 1, limit, excludeIds });
      res.json({ items });
    } catch (err) {
      console.error('Recommendations error:', err);
      res.json({ items: [] });
    }
  });

  // "Songs like this" endpoint — fast cached & guaranteed 10–14 diverse real songs
  const similarCache = new Map<string, { items: any[]; expiresAt: number }>();
  app.get("/api/similar", async (req, res) => {
    const title = String(req.query.title || '').trim();
    const artist = String(req.query.artist || '').trim();
    const excludeId = String(req.query.excludeId || '').trim();
    const limit = Math.min(20, Math.max(10, Number(req.query.limit || 14)));
    if (!title && !artist) return res.json({ items: [] });

    const cleanArtist = artist.replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').trim();
    const cacheKey = `${cleanArtist.toLowerCase()}::${title.toLowerCase()}::${excludeId}::${limit}`;
    const cached = similarCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ items: cached.items });
    }

    try {
      const lowerArtist = cleanArtist.toLowerCase();
      const excludeIds = new Set(excludeId ? [excludeId] : []);
      const avoidArtists = new Set(lowerArtist ? [normKey(cleanArtist)] : []);
      const normTitle = normKey(title);
      const avoidTitleKeywords = normTitle.length >= 4 ? [normTitle] : [];

      const queries: string[] = [];
      const related = RELATED_ARTISTS[lowerArtist];
      if (related && related.length > 0) {
        for (const r of shuffleArray(related).slice(0, 7)) {
          queries.push(`${r} official audio`);
        }
      } else {
        // Check if artist matches any related group so non-primary artists also get rich related pools
        let matchedGroup: string[] | null = null;
        for (const [k, group] of Object.entries(RELATED_ARTISTS)) {
          if (group.some((g) => g.toLowerCase() === lowerArtist) || lowerArtist.includes(k)) {
            matchedGroup = [k, ...group].filter((g) => g.toLowerCase() !== lowerArtist);
            break;
          }
        }
        if (matchedGroup && matchedGroup.length > 0) {
          for (const r of shuffleArray(matchedGroup).slice(0, 7)) {
            queries.push(`${r} official audio`);
          }
        }
      }

      if (cleanArtist) {
        queries.push(`${cleanArtist} radio official audio`);
        queries.push(`artists similar to ${cleanArtist} official audio`);
      }
      if (queries.length < 4 && title && cleanArtist) {
        queries.push(`songs like ${title} ${cleanArtist}`);
      }

      const settled = await Promise.allSettled(Array.from(new Set(queries)).slice(0, 8).map((q) => ytSearch(q)));
      const rawPool: any[] = [];
      for (const s of settled) {
        if (s.status === 'fulfilled' && s.value?.videos) {
          rawPool.push(...s.value.videos.slice(0, 10));
        }
      }

      let items = diversifySongs(shuffleArray(rawPool), {
        maxPerArtist: 2,
        limit,
        excludeIds,
        avoidArtists,
        avoidTitleKeywords,
      });

      // Guarantee at least 10 real songs by topping up from trending/genre seeds if sparse
      if (items.length < 10) {
        const seenIds = new Set([...Array.from(excludeIds), ...items.map((x) => x.id)]);
        const padArtists = shuffleArray(GENRE_SEED_ARTISTS.trending).slice(0, 6);
        const padSettled = await Promise.allSettled(padArtists.map((a) => ytSearch(`${a} official audio`)));
        const padPool: any[] = [];
        for (const s of padSettled) {
          if (s.status === 'fulfilled' && s.value?.videos) {
            padPool.push(...s.value.videos.slice(0, 6));
          }
        }
        const extras = diversifySongs(shuffleArray(padPool), {
          maxPerArtist: 1,
          limit: limit - items.length,
          excludeIds: seenIds,
          avoidArtists,
          avoidTitleKeywords,
        });
        items = [...items, ...extras];
      }

      if (similarCache.size > 150) similarCache.clear();
      similarCache.set(cacheKey, { items, expiresAt: Date.now() + 3 * 60 * 1000 });
      res.json({ items });
    } catch (err) {
      console.error('Similar songs error:', err);
      res.json({ items: [] });
    }
  });

  // Helper to fetch ALL tracks from a YouTube playlist using continuation tokens (breaks past 100!)
  const fetchAllYouTubePlaylistVideos = async (playlistId: string, maxItems = 5000): Promise<any[]> => {
    const htmlRes = await axios.get(`https://www.youtube.com/playlist?hl=en&gl=US&list=${encodeURIComponent(playlistId)}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 15000,
    });
    const html = String(htmlRes.data || '');
    const initMatch = html.match(/var ytInitialData = (\{.*?\});<\/script>/s) || html.match(/ytInitialData\s*=\s*(\{.*?\});/s);
    if (!initMatch) throw new Error('ytInitialData not found');
    const initialData = JSON.parse(initMatch[1]);
    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
    const versionMatch = html.match(/"INNERTUBE_CLIENT_VERSION":"([^"]+)"/);
    const apiKey = apiKeyMatch?.[1] || '';
    const clientVersion = versionMatch?.[1] || '2.20240401.00.00';

    const videos: any[] = [];
    const seen = new Set<string>();

    const extractFromList = (items: any[]): string | null => {
      let nextToken: string | null = null;
      for (const entry of items || []) {
        const vr = entry?.playlistVideoRenderer;
        const vm = entry?.lockupViewModel;
        if (vr?.videoId && YOUTUBE_VIDEO_ID_RE.test(String(vr.videoId).trim())) {
          const id = String(vr.videoId).trim();
          if (!seen.has(id)) {
            seen.add(id);
            const title =
              vr.title?.runs?.map((r: any) => r.text).join('') ||
              vr.title?.simpleText ||
              '';
            const authorName =
              vr.shortBylineText?.runs?.[0]?.text ||
              vr.ownerText?.runs?.[0]?.text ||
              '';
            const thumbs = vr.thumbnail?.thumbnails || [];
            const thumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
            const durText = vr.lengthText?.simpleText || '';
            const durSecs = Number(vr.lengthSeconds || 0);
            videos.push({
              videoId: id,
              title,
              author: { name: authorName },
              thumbnail: thumb,
              duration: { timestamp: durText, seconds: durSecs },
              seconds: durSecs,
            });
          }
        } else if (vm?.contentId && YOUTUBE_VIDEO_ID_RE.test(String(vm.contentId).trim())) {
          const id = String(vm.contentId).trim();
          if (!seen.has(id)) {
            seen.add(id);
            const title = String(vm.metadata?.lockupMetadataViewModel?.title?.content || '').trim();
            const authorName = String(
              vm.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || ''
            ).trim();
            const sources = vm.contentImage?.thumbnailViewModel?.image?.sources || [];
            const thumb = sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
            const durText = String(
              vm.contentImage?.thumbnailViewModel?.overlays?.[0]?.thumbnailBottomOverlayViewModel?.badges?.[0]?.thumbnailBadgeViewModel?.text || ''
            ).trim();
            let durSecs = 0;
            if (durText.includes(':')) {
              const parts = durText.split(':').map(Number);
              if (parts.every((n) => Number.isFinite(n))) {
                durSecs = parts.reduce((acc, p) => acc * 60 + p, 0);
              }
            }
            if (title) {
              videos.push({
                videoId: id,
                title,
                author: { name: authorName },
                thumbnail: thumb,
                duration: { timestamp: durText, seconds: durSecs },
                seconds: durSecs,
              });
            }
          }
        }
        const cont =
          entry?.continuationItemViewModel?.continuationCommand?.innertubeCommand?.continuationCommand?.token ||
          entry?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token ||
          entry?.continuationItemRenderer?.continuationEndpoint?.commandExecutorCommand?.commands?.find(
            (c: any) => c?.continuationCommand?.token
          )?.continuationCommand?.token;
        if (cont) nextToken = cont;
      }
      return nextToken;
    };

    const tabs = initialData?.contents?.twoColumnBrowseResultsRenderer?.tabs || [];
    const sec0 = tabs[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.itemSectionRenderer?.contents || [];
    const firstContents =
      sec0[0]?.playlistVideoListRenderer?.contents || sec0;
    let continuation = extractFromList(firstContents);

    let safetyPages = 0;
    while (continuation && apiKey && videos.length < maxItems && safetyPages < 60) {
      safetyPages++;
      try {
        const contRes = await axios.post(
          `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(apiKey)}`,
          {
            context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'US' } },
            continuation,
          },
          { headers: { 'Content-Type': 'application/json' }, timeout: 15000 }
        );
        const actions = contRes.data?.onResponseReceivedActions || [];
        const items = actions.flatMap((a: any) =>
          a?.appendContinuationItemsAction?.continuationItems || []
        );
        if (items.length === 0) break;
        const nextTok = extractFromList(items);
        if (!nextTok || nextTok === continuation) break;
        continuation = nextTok;
      } catch (err: any) {
        console.warn(`YouTube playlist continuation stopped at ${videos.length}:`, err?.message);
        break;
      }
    }

    return videos.slice(0, maxItems);
  };

  // API route to get ALL songs for a YouTube playlist (supports 2,000+ tracks via continuation tokens!)
  app.get("/api/playlist/:id", async (req, res) => {
    const playlistId = req.params.id;
    try {
      console.log(`YouTube Playlist: Fetching all tracks for "${playlistId}"...`);
      let rawVideos: any[] = [];
      try {
        rawVideos = await fetchAllYouTubePlaylistVideos(playlistId, 5000);
        console.log(`YouTube Playlist: Continuation fetch got ${rawVideos.length} videos`);
      } catch (contErr: any) {
        console.warn(`YouTube continuation fallback to yt-search:`, contErr?.message);
        // @ts-ignore
        const searchResults = await ytSearch({ listId: playlistId });
        rawVideos = searchResults.videos || [];
      }
      const filtered = rawVideos.filter((v: any) => isRealSongVideo(v, true));
      const items = (filtered.length > 0 ? filtered : rawVideos.filter((v: any) => typeof v.videoId === 'string' && YOUTUBE_VIDEO_ID_RE.test(v.videoId.trim())))
        .map((v: any) => formatVideoItem(v));
      res.json({ items, total: items.length });
    } catch (err) {
      console.error("yt-search playlist error:", err);
      res.json({ items: [], total: 0 });
    }
  });

  // API route to get songs for an artist (strictly individual tracks, no mashups/megamixes)
  app.get("/api/artist", async (req, res) => {
    const artistName = req.query.name as string;
    if (!artistName) {
      return res.status(400).json({ error: "Artist name is required" });
    }
    try {
      const cleanedArtist = artistName.replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').trim();
      console.log(`YouTube Search: Fetching songs for artist "${cleanedArtist}"...`);
      const searchResults = await ytSearch(`${cleanedArtist} official audio`);
      
      if (!searchResults || !searchResults.videos) {
        return res.json({ items: [] });
      }

      let videos = searchResults.videos.filter((v: any) => isRealSongVideo(v, false));
      if (videos.length < 4) {
        const extra = await ytSearch(`${cleanedArtist} song`);
        const combined = [...videos, ...(extra?.videos || []).filter((v: any) => isRealSongVideo(v, false))];
        const seen = new Set<string>();
        videos = combined.filter(v => {
          const id = v.videoId.trim();
          if (seen.has(id)) return false;
          seen.add(id);
          return true;
        });
      }

      // Sort Topic / matching artist first
      const lowerArtist = cleanedArtist.toLowerCase();
      videos.sort((a: any, b: any) => {
        const aAuth = String(a.author?.name || '').toLowerCase();
        const bAuth = String(b.author?.name || '').toLowerCase();
        const aTopic = aAuth.includes('topic') && aAuth.includes(lowerArtist);
        const bTopic = bAuth.includes('topic') && bAuth.includes(lowerArtist);
        if (aTopic && !bTopic) return -1;
        if (!aTopic && bTopic) return 1;
        const aMatch = aAuth.includes(lowerArtist);
        const bMatch = bAuth.includes(lowerArtist);
        if (aMatch && !bMatch) return -1;
        if (!aMatch && bMatch) return 1;
        return 0;
      });

      const items = videos.slice(0, 24).map((v: any) => formatVideoItem(v, cleanedArtist));

      // Also fetch albums/EPs for this artist
      let albums: any[] = [];
      try {
        const albumSearch = await ytSearch(`${cleanedArtist} full album`);
        albums = formatUniqueAlbums(albumSearch.playlists || [], cleanedArtist, 8);
      } catch {}

      res.json({ items, albums });
    } catch (err) {
      console.error("yt-search artist error:", err);
      res.json({ items: [], albums: [] });
    }
  });

  // API route to get artist channel info (logo)
  app.get("/api/artist/info", async (req, res) => {
    const artistName = req.query.name as string;
    if (!artistName) return res.status(400).json({ error: "Artist name is required" });
    try {
      const cleanedArtist = artistName.replace(/\s*-\s*Topic$/i, '').replace(/\bVEVO\b/gi, '').trim();
      const searchResults = await ytSearch(cleanedArtist);
      const channel = searchResults.channels?.[0];
      res.json({ 
        name: channel?.name || cleanedArtist,
        thumbnail: channel?.thumbnail || ''
      });
    } catch (err) {
      res.json({ name: artistName, thumbnail: '' });
    }
  });

  // Deterministic, zero-AI weighted track matcher for highly accurate TXT/CSV/Spotify imports
  const tokenizeForMatch = (s: string): string[] =>
    normKey(s)
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !['the', 'and', 'feat', 'ft', 'official', 'audio', 'video', 'lyric', 'lyrics', 'music', 'song', 'hd', '4k', 'hq', 'topic', 'vevo', 'explicit', 'clean'].includes(t));

  const scoreTrackCandidate = (
    video: any,
    expectedTitle: string,
    expectedArtist: string,
    expectedDurationSec: number
  ): number => {
    const rawTitle = String(video.title || '');
    const rawAuthor = String(video.author?.name || '');
    const lowerTitle = rawTitle.toLowerCase();
    const lowerAuthor = rawAuthor.toLowerCase();
    const normTitle = normKey(rawTitle);
    const normAuthor = normKey(rawAuthor);
    const normExpTitle = normKey(expectedTitle);
    const normExpArtist = normKey(expectedArtist);
    const queryCombined = `${expectedTitle} ${expectedArtist}`.toLowerCase();

    let score = 0;

    // 1. Title similarity (heaviest weight)
    if (normExpTitle) {
      const dashParts = rawTitle.split(/\s+[-–—]\s+/);
      const videoTitleOnly = dashParts.length >= 2 ? normKey(dashParts.slice(1).join(' ')) : normTitle;
      const videoTitleLeft = dashParts.length >= 2 ? normKey(dashParts[0]) : normTitle;

      if (videoTitleOnly === normExpTitle || videoTitleLeft === normExpTitle || normTitle === normExpTitle) {
        score += 50;
      } else if (normTitle.includes(normExpTitle)) {
        score += 34;
      } else {
        const expTokens = tokenizeForMatch(expectedTitle);
        const candTokens = new Set(tokenizeForMatch(rawTitle));
        if (expTokens.length > 0) {
          const hits = expTokens.filter((t) => candTokens.has(t)).length;
          const recall = hits / expTokens.length;
          score += Math.round(recall * 36);
          if (hits === 0) score -= 45;
        }
      }
    }

    // 2. Artist similarity (heavy weight when supplied)
    if (normExpArtist) {
      const expArtistTokens = tokenizeForMatch(expectedArtist);
      const authorHasExact = normAuthor === normExpArtist || normAuthor.includes(normExpArtist);
      const titleHasExact = normTitle.includes(normExpArtist);
      if (authorHasExact && titleHasExact) {
        score += 42;
      } else if (authorHasExact) {
        score += 36;
      } else if (titleHasExact) {
        score += 30;
      } else if (expArtistTokens.length > 0) {
        const combinedTokens = new Set([...tokenizeForMatch(rawAuthor), ...tokenizeForMatch(rawTitle)]);
        const hits = expArtistTokens.filter((t) => combinedTokens.has(t)).length;
        if (hits > 0) {
          score += Math.round((hits / expArtistTokens.length) * 24);
        } else {
          score -= 34;
        }
      }
    }

    // 3. Duration match when CSV/Spotify provides track duration
    const candSecs = parseDurationSeconds(video);
    if (expectedDurationSec > 20 && candSecs > 0) {
      const diff = Math.abs(candSecs - expectedDurationSec);
      if (diff <= 3) score += 26;
      else if (diff <= 8) score += 18;
      else if (diff <= 15) score += 9;
      else if (diff <= 25) score -= 4;
      else if (diff <= 45) score -= 18;
      else score -= 32;
    }

    // 4. Official / playable audio quality boosts
    if (lowerAuthor.includes('- topic') || lowerAuthor.endsWith('topic')) score += 18;
    if (lowerTitle.includes('official audio')) score += 14;
    else if (lowerTitle.includes('audio')) score += 8;
    if (lowerTitle.includes('lyric')) score += 6;
    if (lowerTitle.includes('official music video') || lowerTitle.includes('official video')) score += 4;
    if (lowerAuthor.includes('vevo')) score -= 3; // slightly favor Topic/Audio to avoid embed restrictions

    // 5. Penalize non-original versions unless the user explicitly asked for them
    const versionPenalties: [RegExp, number][] = [
      [/\bkaraoke\b|\binstrumental\b|\bbacking track\b/, 50],
      [/\bcovered by\b|\bcover\b/, 38],
      [/\bslowed\b|\breverb\b|\bsped up\b|\bnightcore\b|\b8d audio\b/, 40],
      [/\bremix\b|\bbootleg\b|\bflip\b|\bedit\b/, 30],
      [/\blive\b|\bconcert\b|\btiny desk\b|\bsession\b/, 24],
      [/\bacoustic\b|\bunplugged\b/, 18],
      [/\bparody\b|\breaction\b|\btutorial\b|\blesson\b|\bpiano version\b|\bguitar\b/, 55],
      [/\bclean version\b|\bradio edit\b/, 6],
    ];
    for (const [re, penalty] of versionPenalties) {
      if (re.test(lowerTitle) && !re.test(queryCombined)) {
        score -= penalty;
      }
    }

    return score;
  };

  const importMatchCache = new Map<string, { payload: any; expiresAt: number }>();

  app.post("/api/import/match", async (req, res) => {
    try {
      const rawTitle = String(req.body?.title || req.body?.query || '').trim();
      const rawArtist = String(req.body?.artist || req.body?.artistFilter || '').trim();
      const rawDuration = Number(req.body?.durationSeconds || 0);
      const expectedDuration = Number.isFinite(rawDuration) && rawDuration > 20 ? rawDuration : 0;

      if (!rawTitle && !rawArtist) {
        return res.status(400).json({ error: "Track title or query is required" });
      }

      // If no explicit artist was passed but title contains "Artist - Title", split it for accurate weighting
      let expectedTitle = rawTitle;
      let expectedArtist = rawArtist;
      if (!expectedArtist) {
        const dash = rawTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
        if (dash && dash[1].length <= 42) {
          expectedArtist = dash[1].trim();
          expectedTitle = dash[2].trim();
        }
      }

      const cacheKey = `${normKey(expectedArtist)}::${normKey(expectedTitle)}::${Math.round(expectedDuration / 5)}`;
      const cached = importMatchCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.json(cached.payload);
      }

      const searchQueries = Array.from(
        new Set(
          [
            expectedArtist ? `${expectedArtist} ${expectedTitle} official audio` : `${expectedTitle} official audio`,
            expectedArtist ? `${expectedArtist} ${expectedTitle}` : '',
          ].filter(Boolean)
        )
      );

      const candidateMap = new Map<string, any>();
      for (let qIdx = 0; qIdx < searchQueries.length; qIdx++) {
        try {
          const result = await ytSearch(searchQueries[qIdx]);
          for (const v of (result.videos || [])) {
            if (!isRealSongVideo(v, false)) continue;
            const id = String(v.videoId || '').trim();
            if (id && !candidateMap.has(id)) {
              candidateMap.set(id, v);
            }
          }
          // Skip second query once we already have a strong match
          if (qIdx === 0 && candidateMap.size > 0) {
            const topScore = Math.max(
              ...Array.from(candidateMap.values()).map((v) =>
                scoreTrackCandidate(v, expectedTitle, expectedArtist, expectedDuration)
              )
            );
            if (topScore >= 70) break;
          }
        } catch {}
      }

      // Gentle fallback allowing longer songs (up to 11 min) if strict filter found nothing
      if (candidateMap.size === 0) {
        try {
          const fallbackQuery = expectedArtist ? `${expectedArtist} ${expectedTitle}` : expectedTitle;
          const result = await ytSearch(fallbackQuery);
          for (const v of (result.videos || [])) {
            if (!isRealSongVideo(v, true)) continue;
            const id = String(v.videoId || '').trim();
            if (id && !candidateMap.has(id)) candidateMap.set(id, v);
          }
        } catch {}
      }

      // Also check swapped "Title - Artist" if user's TXT had reversed order and initial score was weak
      if (expectedArtist && candidateMap.size > 0) {
        const bestInitial = Math.max(
          ...Array.from(candidateMap.values()).map((v) =>
            scoreTrackCandidate(v, expectedTitle, expectedArtist, expectedDuration)
          )
        );
        if (bestInitial < 48) {
          try {
            const swapped = await ytSearch(`${expectedTitle} ${expectedArtist} audio`);
            for (const v of (swapped.videos || [])) {
              if (!isRealSongVideo(v, true)) continue;
              const id = String(v.videoId || '').trim();
              if (id && !candidateMap.has(id)) candidateMap.set(id, v);
            }
          } catch {}
        }
      }

      const scored = Array.from(candidateMap.values())
        .map((v) => {
          const normalScore = scoreTrackCandidate(v, expectedTitle, expectedArtist, expectedDuration);
          const swappedScore = expectedArtist
            ? scoreTrackCandidate(v, expectedArtist, expectedTitle, expectedDuration)
            : -999;
          return { v, score: Math.max(normalScore, swappedScore) };
        })
        .sort((a, b) => b.score - a.score);

      if (scored.length === 0) {
        const empty = { bestMatch: null, confidence: 0, alternatives: [] };
        importMatchCache.set(cacheKey, { payload: empty, expiresAt: Date.now() + 2 * 60 * 1000 });
        return res.json(empty);
      }

      const top = scored[0];
      const maxPossible = expectedArtist ? (expectedDuration > 0 ? 140 : 114) : (expectedDuration > 0 ? 96 : 72);
      const confidence = Math.max(12, Math.min(99, Math.round((top.score / maxPossible) * 100)));

      const payload = {
        bestMatch: formatVideoItem(top.v),
        confidence,
        alternatives: scored.slice(1, 6).map((item) => formatVideoItem(item.v)),
      };
      if (importMatchCache.size > 600) importMatchCache.clear();
      importMatchCache.set(cacheKey, { payload, expiresAt: Date.now() + 10 * 60 * 1000 });
      res.json(payload);
    } catch (err) {
      console.error("Import match error:", err);
      res.json({ bestMatch: null, confidence: 0, alternatives: [] });
    }
  });

  // Vite middleware for development (HMR & WS disabled in embedded iframe to prevent WebSocket errors)
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Global error handler to ensure JSON responses
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    console.error("Global Error Handler:", err);
    res.status(err.status || 500).json({
      error: "Internal Server Error",
      message: err.message || "An unexpected error occurred",
      details: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
  });

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  server.on('error', (err: any) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Please ensure no other processes are running on this port.`);
    } else {
      console.error("Server error:", err);
    }
  });
}

startServer().catch(err => {
  console.error("Failed to start server:", err);
});
