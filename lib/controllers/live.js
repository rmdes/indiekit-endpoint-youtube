import { askChannels, getChannels } from "../channels.js";

/**
 * Live status controller
 */
export const liveController = {
  /**
   * Get live status (JSON API)
   * Checks the latest videos by default, ?full=true searches instead
   * Returns live status for all configured channels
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

      const { results, errors } = await askChannels(youtubeConfig, (client) =>
        request.query.full === "true"
          ? client.getLiveStatus()
          : client.getLiveStatusEfficient(),
      );

      const liveStatuses = results.map(({ name, data }) => ({
        channelConfigName: name,
        isLive: data?.isLive || false,
        isUpcoming: data?.isUpcoming || false,
        stream: data
          ? {
              videoId: data.videoId,
              title: data.title,
              thumbnail: data.thumbnail,
              url: `https://www.youtube.com/watch?v=${data.videoId}`,
              scheduledStart: data.scheduledStart,
              actualStart: data.actualStart,
            }
          : null,
      }));

      // Prefer a stream that is live to one that is scheduled
      const current =
        liveStatuses.find(({ isLive }) => isLive) ||
        liveStatuses.find(({ isUpcoming }) => isUpcoming);

      response.json({
        isLive: current?.isLive || false,
        isUpcoming: current?.isUpcoming || false,
        stream: current?.stream || null,
        ...(!isSingle && { liveStatuses, errors }),
        cached: true,
      });
    } catch (error) {
      console.error("[YouTube] Live API error:", error.message);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
