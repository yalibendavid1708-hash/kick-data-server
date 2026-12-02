// YouTube gallery endpoint: GET /api/videos?platforms=youtube&limit=8
// YOUTUBE_API_KEY is read only from Netlify environment variables.

const API = "https://www.googleapis.com/youtube/v3";
const DEFAULT_HANDLE = "peakkickil";
const TTL = 10 * 60 * 1000;
const cache = new Map();
let uploadsPlaylistIdCache = null;

const headers = () => ({
  "Content-Type": "application/json; charset=utf-8",
  "Access-Control-Allow-Origin": process.env.ALLOWED_ORIGIN || "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
});

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers(), ...extra } });

async function youtubeRequest(endpoint, params, apiKey) {
  const url = new URL(`${API}/${endpoint}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("key", apiKey);
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) {
    let reason = "";
    try {
      const body = await response.json();
      reason = body?.error?.errors?.[0]?.reason || body?.error?.status || "";
    } catch {}
    throw new Error(`YouTube API ${endpoint} failed (${response.status})${reason ? `: ${reason}` : ""}`);
  }
  return response.json();
}

async function getUploadsPlaylistId(apiKey) {
  const channelId = (process.env.YOUTUBE_CHANNEL_ID || "").trim();
  if (channelId) {
    if (!/^UC[\w-]{22}$/.test(channelId)) throw new Error("YOUTUBE_CHANNEL_ID is invalid");
    return "UU" + channelId.slice(2);
  }
  if (uploadsPlaylistIdCache) return uploadsPlaylistIdCache;
  const handle = (process.env.YOUTUBE_HANDLE || DEFAULT_HANDLE).trim().replace(/^@/, "");
  const data = await youtubeRequest("channels", { part: "contentDetails", forHandle: "@" + handle }, apiKey);
  const id = data?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!id) throw new Error(`YouTube channel not found: @${handle}`);
  uploadsPlaylistIdCache = id;
  return id;
}

function normalize(items = []) {
  return items.flatMap((item) => {
    const id = item?.contentDetails?.videoId || item?.snippet?.resourceId?.videoId;
    const title = (item?.snippet?.title || "").trim();
    const publishedAt = item?.contentDetails?.videoPublishedAt || "";
    const thumbs = item?.snippet?.thumbnails || {};
    const thumbnail = (thumbs.maxres || thumbs.standard || thumbs.high || thumbs.medium || thumbs.default || {}).url || "";
    if (!/^[\w-]{11}$/.test(id || "") || !title || ["Private video", "Deleted video"].includes(title) || !publishedAt || !thumbnail.startsWith("https://")) return [];
    return [{ id, platform: "youtube", title, url: `https://www.youtube.com/watch?v=${id}`, thumbnail, publishedAt }];
  }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
}

export default async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers() });
  if (req.method !== "GET") return json({ ok: false, error: "method-not-allowed" }, 405);

  const query = new URL(req.url).searchParams;
  const platforms = [...new Set((query.get("platforms") || "youtube").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))].slice(0, 5);
  const limit = Math.min(Math.max(parseInt(query.get("limit"), 10) || 8, 1), 24);
  const status = {};
  const items = [];

  await Promise.all(platforms.map(async (platform) => {
    if (platform !== "youtube") {
      status[platform] = { ok: false, error: "unavailable" };
      return;
    }
    const key = `${platform}:${limit}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL) {
      status[platform] = { ok: true, cached: true };
      items.push(...hit.items);
      return;
    }
    try {
      const apiKey = (process.env.YOUTUBE_API_KEY || "").trim();
      if (!apiKey) throw new Error("missing YOUTUBE_API_KEY");
      const playlistId = await getUploadsPlaylistId(apiKey);
      const data = await youtubeRequest("playlistItems", {
        part: "snippet,contentDetails",
        playlistId,
        maxResults: "50",
      }, apiKey);
      const fresh = normalize(data?.items).slice(0, limit);
      cache.set(key, { items: fresh, at: Date.now() });
      status[platform] = { ok: true };
      items.push(...fresh);
    } catch (error) {
      console.error("[videos] YouTube request failed:", error.message);
      if (hit) {
        status[platform] = { ok: true, stale: true };
        items.push(...hit.items);
      } else {
        status[platform] = { ok: false, error: "fetch-failed" };
      }
    }
  }));

  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const result = {
    ok: Object.values(status).some((entry) => entry.ok),
    generatedAt: new Date().toISOString(),
    platforms: status,
    items: items.slice(0, limit),
  };
  return result.ok
    ? json(result, 200, { "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=300" })
    : json({ ok: false, error: "upstream-unavailable", platforms: status }, 502, { "Cache-Control": "no-store" });
};
