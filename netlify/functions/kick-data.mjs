const KICK_API = "https://api.kick.com";
const TOKEN_URL = "https://id.kick.com/oauth/token";

let tokenCache = { token: null, expiresAt: 0 };

async function getAppToken() {
  if (tokenCache.token && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.token;

  const clientId = process.env.KICK_CLIENT_ID;
  const clientSecret = process.env.KICK_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("Missing KICK_CLIENT_ID or KICK_CLIENT_SECRET environment variables.");

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  if (!response.ok) throw new Error(`Kick token request failed (${response.status}).`);
  const data = await response.json();
  tokenCache = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in || 3600) * 1000) };
  return tokenCache.token;
}

async function kickGet(path, token) {
  const response = await fetch(KICK_API + path, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!response.ok) throw new Error(`Kick API request failed (${response.status}).`);
  return response.json();
}

export default async (req) => {
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=20, s-maxage=20",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET") return new Response(JSON.stringify({ error: "Method not allowed" }), { status: 405, headers });

  try {
    const slug = (new URL(req.url).searchParams.get("channel") || "FizZon").trim();
    const token = await getAppToken();
    const channelResponse = await kickGet(`/public/v1/channels?slug=${encodeURIComponent(slug)}`, token);
    const channel = channelResponse.data?.[0];
    if (!channel) return new Response(JSON.stringify({ error: "Channel not found", channel: slug }), { status: 404, headers });

    let live = channel.stream || null;
    // Use the newer user-livestream endpoint to refresh live metadata when available.
    if (channel.broadcaster_user_id) {
      try {
        const liveResponse = await kickGet(`/public/v1/users/livestreams?user_id=${channel.broadcaster_user_id}`, token);
        live = liveResponse.data?.[0] || null;
      } catch { /* channel response still provides basic status */ }
    }

    const isLive = Boolean(live?.is_live ?? live);
    const result = {
      ok: true,
      updatedAt: new Date().toISOString(),
      channel: {
        slug: channel.slug || slug,
        username: channel.user?.username || channel.username || slug,
        profilePicture: channel.user?.profile_picture || channel.profile_picture || null,
        isLive,
        viewers: isLive ? (live?.viewer_count ?? channel.stream?.viewer_count ?? 0) : 0,
        title: isLive ? (live?.title ?? channel.stream?.title ?? channel.title ?? "") : (channel.title ?? ""),
        category: isLive ? (live?.category?.name ?? channel.stream?.category?.name ?? channel.category?.name ?? null) : (channel.category?.name ?? null),
        startedAt: isLive ? (live?.started_at ?? channel.stream?.started_at ?? null) : null,
        thumbnail: isLive ? (live?.thumbnail ?? channel.stream?.thumbnail ?? null) : null,
      },
      donorRankings: {
        kicks: { weekly: [], monthly: [], allTime: [] },
        gifts: { weekly: [], monthly: [], allTime: [] },
        status: "not_configured",
        note: "Donor rankings require approved event access and persistent storage; this endpoint currently returns live channel data only.",
      },
    };
    return new Response(JSON.stringify(result), { status: 200, headers });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: "Unable to fetch Kick data", detail: error.message }), { status: 502, headers });
  }
};
