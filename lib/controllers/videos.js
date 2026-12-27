import { askChannels, getChannels } from "../channels.js";

/**
 * Videos controller
 */
export const videosController = {
  /**
   * Get latest videos (JSON API)
   * Returns videos from all configured channels
   * @type {import("express").RequestHandler}
   */
  async api(request, response) {
    try {
      const { youtubeConfig } = request.app.locals.application;

      if (!youtubeConfig) {
        return response.status(500).json({ error: "Not configured" });
      }

      const { length } = getChannels(youtubeConfig);
      const isSingle = length === 1;
      if (!youtubeConfig.apiKey || length === 0) {
        return response.status(500).json({ error: "Invalid configuration" });
      }

      const limit = Math.min(
        Math.max(
          parseInt(request.query.limit, 10) || youtubeConfig.limits.videos,
          1,
        ),
        50,
      );

      const { results, errors } = await askChannels(
        youtubeConfig,
        async (client, info, name) => {
          const videos = await client.getLatestVideos(limit);
          return videos.map((video) => ({ ...video, channelConfigName: name }));
        },
      );

      const videos = results.flatMap(({ data }) => data ?? []);

      if (isSingle) {
        return response.json({ videos, count: videos.length, cached: true });
      }

      // Latest videos of all channels, and those of each
      const latest = videos
        .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))
        .slice(0, limit);

      response.json({
        videos: latest,
        videosByChannel: Object.fromEntries(
          results.map(({ name, data }) => [name, data ?? []]),
        ),
        errors,
        count: latest.length,
        cached: true,
      });
    } catch (error) {
      console.error("[YouTube] Videos API error:", error.message);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
