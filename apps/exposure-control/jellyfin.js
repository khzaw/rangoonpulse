// A single Jellyfin subscription serves every visible Overview. Only display
// fields cross the boundary to the browser, never raw sessions or API keys.
const mediaId = (id) => typeof id === "string" && /^[a-f0-9]{32}$/i.test(id) ? id : "";
const label = (value) => typeof value === "string" ? value.trim() : "";
const seconds = (ticks) => Number.isFinite(ticks) && ticks >= 0 ? Math.floor(ticks / 10_000_000) : null;
const part = (prefix, n) => Number.isInteger(n) ? prefix + n : "";

function sessionKey(session) {
  return label(session.Id) || label(session.DeviceId) || JSON.stringify([
    label(session.UserName), label(session.Client), label(session.DeviceName),
    label(session.NowPlayingItem.Id) || label(session.NowPlayingItem.Name),
  ]);
}

function createJellyfin({ url, token, requestUrl, Socket = WebSocket }) {
  const headers = { authorization: 'MediaBrowser Token="' + token + '"' };
  const viewers = new Set();
  const years = new Map();
  let latest, pending, socket, timer;
  let revision = 0;
  let lastMessage = 0;
  let lastConnect = 0;
  let lastPing = 0;

  async function read(path) {
    if (!url || !token) throw new Error("Jellyfin not configured");
    const response = await requestUrl(new URL(path, url), {
      headers, timeoutMs: 4000, totalTimeoutMs: 4000, maxBodyBytes: 1024 * 1024,
    });
    if (response.statusCode !== 200) throw new Error("Jellyfin request failed");
    return JSON.parse(response.body);
  }

  // An episode's ProductionYear may be years after the series premiere.
  function seriesYear(id) {
    const cached = years.get(id);
    if (cached && cached.expires > Date.now()) return cached.promise;
    if (years.size >= 64) years.delete(years.keys().next().value);
    const entry = { expires: Date.now() + 3600000 };
    entry.promise = read("/Items?Ids=" + id + "&EnableImages=false&EnableUserData=false")
      .then((data) => data.Items?.[0]?.ProductionYear)
      .catch(() => { entry.expires = Date.now() + 30000; });
    years.set(id, entry);
    return entry.promise;
  }

  async function row(session) {
    const item = session.NowPlayingItem;
    const play = session.PlayState || {};
    const episode = item.Type === "Episode";
    const series = episode && mediaId(item.SeriesId);
    const name = (episode && label(item.SeriesName)) || label(item.Name) || "Untitled";
    const year = /\(\d{4}\)$/.test(name) ? null : series ? await seriesYear(series) : item.ProductionYear;
    const posterId = series || mediaId(item.AlbumId) || mediaId(item.Id);
    const duration = seconds(item.RunTimeTicks) || null;
    const position = seconds(play.PositionTicks);
    const artists = Array.isArray(item.Artists) ? item.Artists.map(label).filter(Boolean).join(", ") : "";
    return {
      title: name + (Number.isInteger(year) ? " (" + year + ")" : ""),
      subtitle: episode ? label(item.Name) : artists || label(item.Album),
      episode: episode ? part("S", item.ParentIndexNumber) + part("E", item.IndexNumber) : "",
      poster: posterId ? "/api/jellyfin/posters/" + posterId : "",
      viewer: label(session.UserName),
      client: label(session.Client),
      method: label(play.PlayMethod),
      paused: play.IsPaused === true,
      position: duration && position !== null ? Math.min(position, duration) : position,
      duration,
    };
  }

  async function updateSessions(sessions, current) {
    if (!Array.isArray(sessions)) throw new Error("Invalid Jellyfin sessions");
    // Jellyfin can reorder sessions on each report. Keep returning streams in
    // place and append newcomers in encounter order, even for the same viewer.
    const active = sessions.filter((s) => s?.NowPlayingItem).map((session) => {
      const key = sessionKey(session);
      return { session, key, rank: latest?.order.get(key) ?? Number.MAX_SAFE_INTEGER };
    });
    active.sort((a, b) => a.rank - b.rank);
    const value = { sessions: await Promise.all(active.map(({ session }) => row(session))) };
    if (current === revision) {
      const order = new Map(active.map(({ key }, index) => [key, index]));
      latest = { value, order, at: Date.now() };
    }
    return value;
  }

  function snapshot() {
    if (latest?.at > Date.now() - 1000) return Promise.resolve(latest.value);
    if (pending) return pending;
    const start = revision;
    pending = read("/Sessions?activeWithinSeconds=300")
      .then((sessions) => updateSessions(sessions, start))
      .finally(() => { pending = null; });
    return pending;
  }

  async function poster(path) {
    if (!latest?.value.sessions.some((s) => s.poster === path)) return null;
    const id = mediaId(path.split("/").pop());
    if (!id) return null;
    // Primary artwork is anonymous. Never forward a viewer header or token.
    const image = await requestUrl(new URL("/Items/" + id + "/Images/Primary?maxHeight=236&maxWidth=160&quality=90&format=Jpg", url), {
      binary: true, maxBodyBytes: 256 * 1024, timeoutMs: 4000, totalTimeoutMs: 4000,
    });
    return image.statusCode === 200 && image.headers["content-type"] === "image/jpeg" ? image.body : null;
  }

  function publish(value) {
    for (const send of viewers) send(value);
  }

  async function refresh() {
    const start = revision;
    const value = await snapshot().catch(() => null);
    // A late REST response must never undo a seek, pause or stop.
    if (start === revision) publish(value);
  }

  function connect() {
    lastMessage = lastConnect = Date.now();
    if (!url || !token) return;
    const endpoint = new URL("/socket?deviceId=rangoonpulse-controlpanel", url);
    endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
    const ws = new Socket(endpoint, { headers });
    socket = ws;
    ws.onopen = () => {
      if (socket === ws) ws.send(JSON.stringify({ MessageType: "SessionsStart", Data: "0,1000" }));
    };
    ws.onmessage = async ({ data }) => {
      if (socket !== ws) return;
      try {
        if (typeof data !== "string" || data.length > 1024 * 1024) throw new Error("Invalid Jellyfin event");
        const message = JSON.parse(data);
        lastMessage = Date.now();
        if (message.MessageType !== "Sessions") return;
        const current = ++revision;
        const value = await updateSessions(message.Data, current);
        if (current !== revision) return;
        publish(value);
      } catch {
        ws.close();
      }
    };
    ws.onclose = () => {
      if (socket === ws) socket = null;
    };
  }

  // Fall back to a shared REST read during a disconnect or a silent stream.
  // Jellyfin can be quiet while idle and requests a keepalive within 60s.
  function maintain() {
    const now = Date.now();
    if (socket && now - lastMessage > 45000) socket.close();
    if (!socket && now - lastConnect >= 10000) connect();
    if (now - lastPing >= 20000) {
      lastPing = now;
      if (socket?.readyState === 1) socket.send(JSON.stringify({ MessageType: "KeepAlive" }));
      publish(undefined);
    }
    const silence = latest?.value.sessions.length ? 5000 : 30000;
    if (!pending && (!socket || !latest || now - latest.at > silence)) refresh();
  }

  function subscribe(send) {
    viewers.add(send);
    if (viewers.size === 1) {
      lastPing = Date.now();
      connect();
      timer = setInterval(maintain, 2000);
    }
    if (latest?.at > Date.now() - 1000) send(latest.value);
    else if (viewers.size === 1 || !pending) refresh();
    return () => {
      viewers.delete(send);
      if (viewers.size) return;
      clearInterval(timer);
      revision++;
      latest = null;
      socket?.close();
      socket = null;
    };
  }

  return { snapshot, subscribe, poster };
}

module.exports = { createJellyfin };
