import { IndiekitError } from "@indiekit/error";

/**
 * YouTube Data API v3 client
 *
 * Quota, per day:
 * - channels.list, playlistItems.list, videos.list: 1 unit each, of 10,000
 * - search.list: a separate allowance of 100 requests
 */

const API_BASE = "https://www.googleapis.com/youtube/v3";

const DAY = 86_400_000;

/**
 * YouTube's answers, shared by every client: each request makes its own.
 * Holds the promise, so that simultaneous requests share one answer.
 * @type {Map<string, {data: Promise<any>, timestamp: number, expires: number}>}
 */
const cache = new Map();

export class YouTubeClient {
  /**
   * @param {object} options
   * @param {string} options.apiKey - YouTube Data API key
   * @param {string} options.channelId - Channel ID (UC...)
   * @param {string} [options.channelHandle] - Channel handle (@...)
   * @param {number} [options.cacheTtl] - Cache TTL in ms (default: 5 min)
   * @param {number} [options.liveCacheTtl] - Live status cache TTL in ms (default: 1 min)
   */
  constructor(options) {
    this.apiKey = options.apiKey;
    this.channelId = options.channelId;
    this.channelHandle = options.channelHandle;
    this.cacheTtl = options.cacheTtl ?? 300_000; // 5 minutes
    this.liveCacheTtl = options.liveCacheTtl ?? 60_000; // 1 minute
  }

  /**
   * Make API request, or use its last answer
   * @param {string} endpoint - API endpoint
   * @param {object} params - Query parameters
   * @param {number} ttl - How old the last answer may be, in milliseconds
   * @returns {Promise<object>}
   */
  async request(endpoint, params, ttl) {
    const url = new URL(`${API_BASE}/${endpoint}`);
    url.searchParams.set("key", this.apiKey);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }

    const cacheKey = url.toString();
    const now = Date.now();
    for (const [key, { expires }] of cache) {
      if (expires <= now) cache.delete(key);
    }
    const cached = cache.get(cacheKey);
    if (cached && now - cached.timestamp < ttl) return cached.data;

    const data = this.fetch(url);
    const entry = { data, timestamp: now, expires: now + ttl };
    cache.set(cacheKey, entry);
    data.catch(() => {
      if (cache.get(cacheKey) === entry) cache.delete(cacheKey);
    });

    return data;
  }

  /**
   * Fetch from YouTube
   * @param {URL} url - Address
   * @returns {Promise<object>}
   */
  async fetch(url) {
    const response = await fetch(url);

    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new IndiekitError(
        `YouTube: ${error?.message || response.statusText || response.status}`,
        { status: response.status, code: "youtube_error" },
      );
    }

    return response.json();
  }

  /**
   * Get channel info (cached)
   * @returns {Promise<object>} - Channel info including uploads playlist ID
   */
  async getChannelInfo() {
    const params = {
      part: "snippet,contentDetails,statistics,brandingSettings",
    };

    // Use channelId if available, otherwise resolve from handle
    if (this.channelId) {
      params.id = this.channelId;
    } else if (this.channelHandle) {
      // Remove @ if present
      const handle = this.channelHandle.replace(/^@/, "");
      params.forHandle = handle;
    } else {
      throw new Error("Either channelId or channelHandle is required");
    }

    const data = await this.request("channels", params, DAY);

    if (!data.items || data.items.length === 0) {
      throw new IndiekitError("YouTube: Channel not found", {
        status: 404,
        code: "youtube_error",
      });
    }

    const channel = data.items[0];
    return {
      id: channel.id,
      title: channel.snippet.title,
      description: channel.snippet.description,
      customUrl: channel.snippet.customUrl,
      thumbnail: channel.snippet.thumbnails?.medium?.url,
      subscriberCount: parseInt(channel.statistics.subscriberCount, 10) || 0,
      videoCount: parseInt(channel.statistics.videoCount, 10) || 0,
      viewCount: parseInt(channel.statistics.viewCount, 10) || 0,
      uploadsPlaylistId: channel.contentDetails?.relatedPlaylists?.uploads,
      bannerUrl: channel.brandingSettings?.image?.bannerExternalUrl,
    };
  }

  /**
   * Get latest videos from channel
   * Uses uploads playlist, as a search has a much smaller allowance.
   * Always asks for 50: it costs the same, and serves every limit.
   * @param {number} [maxResults] - Number of videos to return, up to 50
   * @param {number} [ttl] - How old the details may be, in milliseconds
   * @returns {Promise<Array>} - List of videos
   */
  async getLatestVideos(maxResults = 10, ttl = this.cacheTtl) {
    // Get channel info to get uploads playlist ID
    const channel = await this.getChannelInfo();
    if (!channel.uploadsPlaylistId) {
      throw new Error("Could not find uploads playlist");
    }

    let playlistData;
    try {
      playlistData = await this.request(
        "playlistItems",
        {
          part: "contentDetails",
          playlistId: channel.uploadsPlaylistId,
          maxResults: 50,
        },
        this.cacheTtl,
      );
    } catch (error) {
      // A channel without videos has no uploads playlist
      if (error.status === 404) return [];
      throw error;
    }

    if (!playlistData.items?.length) return [];

    const ids = playlistData.items.map((item) => item.contentDetails.videoId);

    // Get video details for duration, view count, live status
    const videosData = await this.request(
      "videos",
      {
        part: "snippet,contentDetails,statistics,liveStreamingDetails",
        id: ids.join(","),
      },
      ttl,
    );

    // Keep the order of the playlist, latest first
    return ids
      .flatMap((id) => videosData.items.find((video) => video.id === id) ?? [])
      .slice(0, maxResults)
      .map((video) => this.formatVideo(video));
  }

  /**
   * Check if channel is currently live, by searching
   * @returns {Promise<object|null>} - Live stream info or null
   */
  async getLiveStatus() {
    const channel = await this.getChannelInfo();

    const data = await this.request(
      "search",
      {
        part: "snippet",
        channelId: channel.id,
        eventType: "live",
        type: "video",
        maxResults: 1,
      },
      // 100 searches a day are allowed: one every 15 minutes is 96
      Math.max(this.liveCacheTtl, 900_000),
    );

    const liveItem = data.items?.[0];
    if (!liveItem) return null;

    return {
      isLive: true,
      videoId: liveItem.id.videoId,
      title: liveItem.snippet.title,
      thumbnail: liveItem.snippet.thumbnails?.medium?.url,
    };
  }

  /**
   * Check if channel is live, or soon will be, from its latest videos
   * @returns {Promise<object|null>} - Live stream info or null
   */
  async getLiveStatusEfficient() {
    const videos = await this.getLatestVideos(
      50,
      Math.min(this.liveCacheTtl, this.cacheTtl),
    );

    // A stream that never started stays scheduled forever: allow it a day
    const liveVideo =
      videos.find((video) => video.isLive) ||
      videos.find(
        (video) =>
          video.isUpcoming &&
          Date.parse(video.scheduledStart) > Date.now() - DAY,
      );
    if (!liveVideo) return null;

    return {
      isLive: liveVideo.isLive,
      isUpcoming: liveVideo.isUpcoming,
      videoId: liveVideo.id,
      title: liveVideo.title,
      thumbnail: liveVideo.thumbnail,
      scheduledStart: liveVideo.scheduledStart,
      actualStart: liveVideo.actualStart,
    };
  }

  /**
   * Format video data
   * @param {object} video - Raw video data from API
   * @returns {object} - Formatted video
   */
  formatVideo(video) {
    const liveDetails = video.liveStreamingDetails;
    const isLive = Boolean(
      liveDetails?.actualStartTime && !liveDetails.actualEndTime,
    );
    const isUpcoming = Boolean(
      liveDetails?.scheduledStartTime &&
        !liveDetails.actualStartTime &&
        !liveDetails.actualEndTime,
    );

    return {
      id: video.id,
      title: video.snippet.title,
      description: video.snippet.description,
      thumbnail: video.snippet.thumbnails?.medium?.url,
      thumbnailHigh: video.snippet.thumbnails?.high?.url,
      channelId: video.snippet.channelId,
      channelTitle: video.snippet.channelTitle,
      publishedAt: video.snippet.publishedAt,
      duration: this.parseDuration(video.contentDetails?.duration),
      durationFormatted: this.formatDuration(video.contentDetails?.duration),
      viewCount: parseInt(video.statistics?.viewCount, 10) || 0,
      likeCount: parseInt(video.statistics?.likeCount, 10) || 0,
      commentCount: parseInt(video.statistics?.commentCount, 10) || 0,
      isLive,
      isUpcoming,
      scheduledStart: liveDetails?.scheduledStartTime,
      actualStart: liveDetails?.actualStartTime,
      concurrentViewers: liveDetails?.concurrentViewers
        ? parseInt(liveDetails.concurrentViewers, 10)
        : null,
      url: `https://www.youtube.com/watch?v=${video.id}`,
    };
  }

  /**
   * Parse ISO 8601 duration to seconds
   * @param {string} duration - ISO 8601 duration (PT1H2M3S, or P1DT2H)
   * @returns {number} - Duration in seconds
   */
  parseDuration(duration) {
    if (!duration) return 0;
    const match = duration.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?/);
    if (!match) return 0;
    const [days, hours, minutes, seconds] = match
      .slice(1)
      .map((value) => Number(value) || 0);
    return days * 86_400 + hours * 3600 + minutes * 60 + seconds;
  }

  /**
   * Format duration for display
   * @param {string} duration - ISO 8601 duration
   * @returns {string} - Formatted duration (1:02:03 or 2:03)
   */
  formatDuration(duration) {
    const totalSeconds = this.parseDuration(duration);
    if (totalSeconds === 0) return "0:00";

    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
    }
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  }

  /**
   * Clear all caches
   */
  clearCache() {
    cache.clear();
  }
}
