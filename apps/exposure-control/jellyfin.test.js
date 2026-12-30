const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createJellyfin } = require("./jellyfin.js");

const series = "a".repeat(32);
const item = {
  Type: "Episode", SeriesName: "Example", SeriesId: series, Id: "b".repeat(32),
  Name: "Episode 10", ProductionYear: 2026, ParentIndexNumber: 2, IndexNumber: 10,
  RunTimeTicks: 33700000000, Path: "/private",
};
const playing = (position, paused = false) => ({
  NowPlayingItem: item, UserName: "Viewer", PlayState: { PositionTicks: position * 10000000, IsPaused: paused },
});
const response = (value) => ({ statusCode: 200, body: JSON.stringify(value) });
const flush = () => new Promise(setImmediate);

function panel(requestUrl) {
  const sockets = [];
  class Socket {
    constructor(url, opts) {
      assert.equal(url.protocol, "ws:");
      assert.equal(url.pathname, "/socket");
      assert.equal(url.searchParams.size, 1);
      assert.ok(url.searchParams.has("deviceId"));
      assert.equal(opts.headers.authorization, 'MediaBrowser Token="test-key"');
      sockets.push(this);
      this.readyState = 1;
    }
    send(data) { this.last = JSON.parse(data); }
    close() { this.readyState = 3; this.onclose(); }
    push(sessions) {
      return this.onmessage({ data: JSON.stringify({ MessageType: "Sessions", Data: sessions }) });
    }
  }
  const api = createJellyfin({ url: "http://jellyfin.test", token: "test-key", requestUrl, Socket });
  return { sockets, api };
}

test("one Jellyfin socket pushes seeks, pauses and stops to all viewers, ahead of late snapshots", async (t) => {
  let resolveRead;
  const read = new Promise((resolve) => { resolveRead = resolve; });
  let lookups = 0;
  const { api, sockets } = panel(async (url) => {
    if (url.pathname === "/Sessions") return read;
    assert.equal(url.searchParams.get("Ids"), series);
    lookups++;
    return response({ Items: [{ ProductionYear: 2024 }] });
  });
  const first = [], second = [];
  const unsubscribe = api.subscribe((data) => first.push(data));
  const leave = api.subscribe((data) => second.push(data));
  t.after(() => { unsubscribe(); leave(); });
  assert.equal(sockets.length, 1);
  const ws = sockets[0];
  ws.onopen();
  assert.deepEqual(ws.last, { MessageType: "SessionsStart", Data: "0,1000" });
  await ws.push([playing(665)]);
  await ws.push([playing(28, true)]);
  resolveRead(response([playing(1)]));
  await flush();
  assert.equal(lookups, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((data) => data.sessions[0].position), [665, 28]);
  assert.deepEqual(first[1].sessions[0], {
    title: "Example (2024)", subtitle: "Episode 10", episode: "S2E10", poster: "/api/jellyfin/posters/" + series,
    viewer: "Viewer", client: "", method: "", paused: true, position: 28, duration: 3370,
  });
  unsubscribe();
  assert.equal(ws.readyState, 1);
  await ws.push([]);
  assert.deepEqual(second.at(-1), { sessions: [] });
  assert.equal(first.length, 2);
  leave();
  assert.equal(ws.readyState, 3);
});

test("Now Playing keeps each session in place across reordered snapshots and live updates", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100000 });
  const stream = (id, user, position, paused) => ({
    ...playing(position, paused), Id: id, UserName: user, Client: "Web",
    NowPlayingItem: { Name: "Same movie", RunTimeTicks: item.RunTimeTicks },
  });
  const tv = stream("tv", "Sam", 100);
  const tablet = stream("tablet", "Sam", 200);
  const phone = stream("phone", "Alex", 300);
  let snapshot = [tv, tablet];
  const { api, sockets } = panel(async () => response(snapshot));
  const updates = [];
  t.after(api.subscribe((value) => updates.push(value)));
  const positions = () => updates.at(-1).sessions.map((s) => s.position);
  await flush();
  assert.deepEqual(positions(), [100, 200]);

  const ws = sockets[0];
  await ws.push([tablet, tv]);
  assert.deepEqual(positions(), [100, 200]);
  await ws.push([phone, stream("tablet", "Sam", 25, true), stream("tv", "Sam", 101)]);
  assert.deepEqual(positions(), [101, 25, 300]);
  assert.equal(updates.at(-1).sessions[1].paused, true);
  await ws.push([phone, tablet]);
  assert.deepEqual(positions(), [200, 300]);

  ws.close();
  snapshot = [tv, phone, tablet];
  t.mock.timers.tick(2000);
  await flush();
  assert.deepEqual(positions(), [200, 300, 100]);
});

test("missing session IDs fall back to device and media details without exposing identifiers", async (t) => {
  const streams = [
    { DeviceId: "private-tv", NowPlayingItem: { Name: "Film" }, PlayState: { PositionTicks: 10000000 } },
    { DeviceId: "private-tablet", NowPlayingItem: { Name: "Film" }, PlayState: { PositionTicks: 20000000 } },
    { NowPlayingItem: { Name: "Radio" } },
    { NowPlayingItem: { Name: "Concert" } },
  ];
  const { api, sockets } = panel(async () => response(streams));
  const updates = [];
  t.after(api.subscribe((value) => updates.push(value)));
  await flush();
  await sockets[0].push(streams.toReversed());
  assert.equal(updates[0].sessions.length, 4);
  assert.deepEqual(updates[1], updates[0]);
  assert.doesNotMatch(JSON.stringify(updates), /private-/);
});

test("artwork is restricted to current items, uses no key and preserves the JPEG bytes", async () => {
  const jpeg = Buffer.from([255, 216, 255, 217]);
  const { api } = panel(async (url, opts) => {
    if (url.pathname === "/Sessions") {
      return response([{ NowPlayingItem: { ...item, SeriesName: "Example (2024)" } }]);
    }
    assert.equal(url.pathname, "/Items/" + series + "/Images/Primary");
    assert.equal(url.searchParams.get("maxHeight"), "236");
    assert.equal(opts.headers, undefined);
    assert.equal(opts.binary, true);
    return { statusCode: 200, headers: { "content-type": "image/jpeg" }, body: jpeg };
  });
  const { sessions } = await api.snapshot();
  assert.equal(sessions[0].title, "Example (2024)");
  assert.equal(await api.poster("/api/jellyfin/posters/" + item.Id), null);
  assert.deepEqual(await api.poster(sessions[0].poster), jpeg);
});

test("a disconnected stream falls back to sessions and reconnects while viewers remain", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100000 });
  let calls = 0;
  const { api, sockets } = panel(async () => { calls++; return response([]); });
  const data = [];
  const leave = api.subscribe((value) => data.push(value));
  t.after(leave);
  await flush();
  sockets[0].close();
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(calls, 2);
  assert.deepEqual(data.at(-1), { sessions: [] });
  t.mock.timers.tick(8000);
  await flush();
  assert.equal(sockets.length, 2);
  await sockets[1].push([{ NowPlayingItem: { Name: "Movie", ProductionYear: 2020 } }]);
  assert.equal(data.at(-1).sessions[0].title, "Movie (2020)");
  leave();
  t.mock.timers.tick(60000);
  assert.equal(sockets.length, 2);
});
