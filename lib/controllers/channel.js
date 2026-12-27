import { askChannels, getChannels } from "../channels.js";

/**
 * Channel controller
 */
export const channelController = {
  /**
   * Get channel info (JSON API)
   * Returns array of channels if multiple configured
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

      const { results, errors } = await askChannels(
        youtubeConfig,
        (client, info, name) => ({ ...info, configName: name }),
      );
      const channels = results.flatMap(({ data }) => data ?? []);

      response.json({
        ...(!isSingle && { channels, errors }),
        channel: channels[0], // Only or primary channel
        cached: true,
      });
    } catch (error) {
      console.error("[YouTube] Channel API error:", error.message);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
