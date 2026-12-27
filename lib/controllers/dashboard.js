import { getChannels, getClient } from "../channels.js";

/**
 * Dashboard controller
 */
export const dashboardController = {
  /**
   * Render dashboard page
   * @type {import("express").RequestHandler}
   */
  async get(request, response, next) {
    try {
      const { youtubeConfig } = request.app.locals.application;

      if (!youtubeConfig) {
        return response.status(500).render("youtube", {
          title: "YouTube",
          error: "YouTube endpoint not configured",
        });
      }

      const { apiKey, limits } = youtubeConfig;

      if (!apiKey) {
        return response.render("youtube", {
          title: response.locals.__("youtube.title"),
          error: response.locals.__("youtube.error.noApiKey"),
        });
      }

      const allChannels = getChannels(youtubeConfig);

      if (allChannels.length === 0) {
        return response.render("youtube", {
          title: response.locals.__("youtube.title"),
          error: response.locals.__("youtube.error.noChannel"),
        });
      }

      // Fetch data for all configured channels
      const channelsData = [];

      for (const channelConfig of allChannels) {
        const client = getClient(youtubeConfig, channelConfig);

        try {
          const [channel, videos, liveStatus] = await Promise.all([
            client.getChannelInfo(),
            client.getLatestVideos(limits.videos),
            client.getLiveStatusEfficient(),
          ]);

          channelsData.push({
            name: channelConfig.name || channel.title,
            channel,
            videos,
            liveStatus,
            isLive: liveStatus?.isLive || false,
            isUpcoming: liveStatus?.isUpcoming || false,
          });
        } catch (apiError) {
          console.error(
            `[YouTube] API error for channel ${channelConfig.name || channelConfig.id || channelConfig.handle}:`,
            apiError.message,
          );
          // Continue with other channels even if one fails
          channelsData.push({
            name:
              channelConfig.name || channelConfig.id || channelConfig.handle,
            error: apiError.message,
          });
        }
      }

      // For backward compatibility, also expose first channel's data at top level
      const primaryData = channelsData[0] || {};

      response.render("youtube", {
        title: response.locals.__("youtube.title"),
        // Shown by Indiekit’s layout. With several channels, each shows its own
        error: allChannels.length === 1 && primaryData.error,
        // Multi-channel data
        channelsData,
        isMultiChannel: allChannels.length > 1,
        // Backward compatible single-channel data (first channel)
        channel: primaryData.channel,
        videos: primaryData.videos,
        liveStatus: primaryData.liveStatus,
        isLive: primaryData.isLive || false,
        isUpcoming: primaryData.isUpcoming || false,
        mountPath: request.baseUrl,
      });
    } catch (error) {
      console.error("[YouTube] Dashboard error:", error);
      next(error);
    }
  },

  /**
   * Trigger manual cache refresh
   * @type {import("express").RequestHandler}
   */
  async refresh(request, response) {
    try {
      const { youtubeConfig } = request.app.locals.application;

      if (!youtubeConfig) {
        return response.status(500).json({ error: "Not configured" });
      }

      const [primaryChannel] = getChannels(youtubeConfig);

      if (!primaryChannel) {
        return response.status(500).json({ error: "No channel configured" });
      }

      const client = getClient(youtubeConfig, primaryChannel);

      // Clear cache and refetch
      client.clearCache();
      const [channel, videos] = await Promise.all([
        client.getChannelInfo(),
        client.getLatestVideos(youtubeConfig.limits.videos),
      ]);

      response.json({
        success: true,
        channel: channel.title,
        videoCount: videos.length,
        message: `Refreshed ${videos.length} videos from ${channel.title}`,
      });
    } catch (error) {
      console.error("[YouTube] Refresh error:", error.message);
      response.status(error.status || 500).json({ error: error.message });
    }
  },
};
