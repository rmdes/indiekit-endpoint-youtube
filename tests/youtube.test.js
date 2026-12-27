import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import YouTubeEndpoint from "../index.js";
import { channelController } from "../lib/controllers/channel.js";
import { dashboardController } from "../lib/controllers/dashboard.js";
import { liveController } from "../lib/controllers/live.js";
import { videosController } from "../lib/controllers/videos.js";
import { YouTubeClient } from "../lib/youtube-client.js";

const HOUR = 3_600_000;
const iso = (offset) => new Date(Date.now() + offset).toISOString();

/** What the stand-in YouTube knows, by handle */
let channels;
let calls;

/** Answer as the YouTube Data API does */
globalThis.fetch = async (address) => {
  const url = new URL(address);
  const method = url.pathname.split("/").pop();
  const get = (name) => url.searchParams.get(name);
  calls.push(method);
  const items = (list) => Response.json({ items: list });
  const refuse = (status, message) =>
    Response.json({ error: { message } }, { status });

  if (method === "channels") {
    const channel = channels[get("forHandle")];
    if (channel?.refused) return refuse(403, "Quota exceeded");
    return items(
      channel
        ? [
            {
              id: get("forHandle"),
              snippet: { title: `${get("forHandle")} title` },
              statistics: { videoCount: String(channel.videos.length) },
              contentDetails: { relatedPlaylists: { uploads: get("forHandle") } },
            },
          ]
        : undefined,
    );
  }
  if (method === "playlistItems") {
    const { videos } = channels[get("playlistId")];
    if (videos.length === 0) return refuse(404, "Playlist not found");
    return items(
      videos
        .slice(0, Number(get("maxResults")))
        .map(({ id }) => ({ contentDetails: { videoId: id } })),
    );
  }
  if (method === "videos") {
    const ids = get("id").split(",");
    return items(
      Object.values(channels)
        .flatMap(({ videos }) => videos)
        .filter(({ id }) => ids.includes(id))
        .reverse(),
    );
  }
  const { search } = channels[get("channelId")];
  if (!search) return refuse(429, "Search quota exceeded");
  return items(search);
};

const video = (id, liveStreamingDetails) => ({
  id,
  snippet: { title: id, publishedAt: iso(-HOUR) },
  contentDetails: { duration: "PT2M3S" },
  statistics: {},
  liveStreamingDetails,
});
const live = (id) => video(id, { actualStartTime: iso(-HOUR) });
const upcoming = (id, offset = HOUR) =>
  video(id, { scheduledStartTime: iso(offset) });

/** Call a controller the way Indiekit does */
async function call(handler, options, query = {}) {
  const Indiekit = { config: { application: {} }, addEndpoint() {} };
  new YouTubeEndpoint({ apiKey: "key", ...options }).init(Indiekit);
  const result = { status: 200 };
  const response = {
    locals: { __: (key) => key },
    status(code) {
      result.status = code;
      return response;
    },
    json(body) {
      result.body = body;
    },
    render(view, locals) {
      result.locals = locals;
    },
  };
  await handler(
    { app: { locals: Indiekit.config }, baseUrl: "/youtube", query },
    response,
    (error) => {
      throw error;
    },
  );
  return result;
}

const ada = { channelHandle: "@ada" };
const both = {
  channels: [{ handle: "@ada", name: "Ada" }, { handle: "@bob" }],
};
const count = (method) => calls.filter((call) => call === method).length;

beforeEach(() => {
  new YouTubeClient({}).clearCache();
  calls = [];
  channels = {
    ada: { videos: [video("a1"), video("a2"), video("a3")], search: [] },
    bob: { videos: [video("b1")], search: [] },
  };
});

describe("live status", () => {
  it("says when a channel is live", async () => {
    channels.ada.videos.push(live("a4"));
    const { body } = await call(liveController.api, ada);
    assert.equal(body.isLive, true);
    assert.equal(body.stream.videoId, "a4");
  });

  it("says when a stream is scheduled", async () => {
    channels.ada.videos.unshift(upcoming("a0"));
    const { body } = await call(liveController.api, ada);
    assert.equal(body.isLive, false);
    assert.equal(body.isUpcoming, true);
    assert.ok(body.stream.scheduledStart);
  });

  it("prefers a stream that is live to one that is scheduled", async () => {
    channels.ada.videos.unshift(upcoming("a0"), live("a4"));
    const { body } = await call(liveController.api, ada);
    assert.equal(body.stream.videoId, "a4");
  });

  it("forgets a scheduled stream that never started", async () => {
    channels.ada.videos.unshift(upcoming("a0", -48 * HOUR));
    const { body } = await call(liveController.api, ada);
    assert.equal(body.isUpcoming, false);
    assert.equal(body.stream, null);
  });

  it("searches on request, and keeps the answer", async () => {
    channels.ada.search = [
      { id: { videoId: "s1" }, snippet: { title: "Found" } },
    ];
    const options = { ...ada, liveCacheTtl: 0 };
    const { body } = await call(liveController.api, options, { full: "true" });
    await call(liveController.api, options, { full: "true" });
    assert.equal(body.isLive, true);
    assert.equal(body.stream.videoId, "s1");
    assert.equal(count("search"), 1);
  });

  it("does not say offline when the search was refused", async () => {
    channels.ada.search = undefined;
    const { status } = await call(liveController.api, ada, { full: "true" });
    assert.equal(status, 429);
  });

  it("shows on the dashboard", async () => {
    channels.ada.videos.push(live("a4"));
    const { locals } = await call(dashboardController.get, ada);
    assert.equal(locals.isLive, true);
  });
});

describe("requests to YouTube", () => {
  it("are shared by all addresses, whatever the limit", async () => {
    await Promise.all([
      call(channelController.api, ada),
      call(videosController.api, ada),
      call(liveController.api, ada),
    ]);
    const { body } = await call(videosController.api, ada, { limit: "2" });
    await call(videosController.api, ada, { limit: "3" });
    assert.deepEqual(
      body.videos.map(({ id }) => id),
      ["a1", "a2"],
    );
    assert.deepEqual(calls.sort(), ["channels", "playlistItems", "videos"]);
  });

  it("are not remembered when they fail", async () => {
    channels.ada.refused = true;
    await call(videosController.api, ada);
    channels.ada.refused = false;
    const { status } = await call(videosController.api, ada);
    assert.equal(status, 200);
  });
});

describe("errors", () => {
  it("are passed on instead of an empty answer", async () => {
    channels.ada.refused = true;
    for (const controller of [
      channelController,
      videosController,
      liveController,
    ]) {
      const { status, body } = await call(controller.api, ada);
      assert.equal(status, 403);
      assert.match(body.error, /Quota exceeded/);
    }
  });

  it("name the channel that failed, and keep the others", async () => {
    channels.ada.refused = true;
    const { status, body } = await call(videosController.api, both);
    assert.equal(status, 200);
    assert.equal(body.videos.length, 1);
    assert.deepEqual(body.errors, [
      { channelConfigName: "Ada", error: "YouTube: Quota exceeded" },
    ]);
  });

  it("show on the dashboard", async () => {
    channels.ada.refused = true;
    const { locals } = await call(dashboardController.get, ada);
    // Indiekit's layout shows `error` as text, and fails on an object
    assert.equal(locals.error, "YouTube: Quota exceeded");
  });

  it("show on the dashboard when a setting is missing", async () => {
    const { locals } = await call(dashboardController.get, { apiKey: "" });
    assert.equal(locals.error, "youtube.error.noApiKey");
  });

  it("say when there is no such channel", async () => {
    const { status } = await call(channelController.api, {
      channelHandle: "@nobody",
    });
    assert.equal(status, 404);
  });

  it("are not raised for a channel without videos", async () => {
    channels.ada.videos = [];
    const { status, body } = await call(videosController.api, ada);
    assert.equal(status, 200);
    assert.deepEqual(body.videos, []);
  });
});

describe("answers", () => {
  it("name a channel after its title when it has no other name", async () => {
    const { body } = await call(videosController.api, both);
    assert.deepEqual(Object.keys(body.videosByChannel), ["Ada", "bob title"]);
    const { body: info } = await call(channelController.api, both);
    assert.deepEqual(
      info.channels.map(({ configName }) => configName),
      ["Ada", "bob title"],
    );
  });

  it("ignore a negative limit", async () => {
    const { body } = await call(videosController.api, ada, { limit: "-1" });
    assert.equal(body.videos.length, 1);
  });

  it("count the days of a long stream", () => {
    const client = new YouTubeClient({});
    assert.equal(client.formatDuration("P1DT2H3M4S"), "26:03:04");
    assert.equal(client.formatDuration("P1D"), "24:00:00");
    assert.equal(client.formatDuration("PT2M3S"), "2:03");
  });
});
