import { YouTubeClient } from "./youtube-client.js";

/**
 * Get channels from configuration, which has either several or one
 * @param {object} config - YouTube configuration
 * @returns {Array<{id?: string, handle?: string, name?: string}>} - Channels
 */
export function getChannels({ channelId, channelHandle, channels }) {
  if (Array.isArray(channels) && channels.length > 0) return channels;

  if (channelId || channelHandle) {
    return [{ id: channelId, handle: channelHandle, name: "Primary" }];
  }

  return [];
}

/**
 * Get client for channel
 * @param {object} config - YouTube configuration
 * @param {object} channel - Channel, from configuration
 * @returns {YouTubeClient} - Client
 */
export const getClient = (config, { id, handle }) =>
  new YouTubeClient({ ...config, channelId: id, channelHandle: handle });

/**
 * Ask YouTube something about every channel
 * @param {object} config - YouTube configuration
 * @param {Function} ask - Called with a channel’s client, information and name
 * @returns {Promise<{results: Array, errors: Array}>} - Answers in order, with
 * `error` for a channel that failed. If every channel failed, throws.
 */
export async function askChannels(config, ask) {
  const results = await Promise.all(
    getChannels(config).map(async (channel) => {
      let name = channel.name || channel.handle || channel.id;
      try {
        const client = getClient(config, channel);
        const info = await client.getChannelInfo();
        name = channel.name || info.title;
        return { name, data: await ask(client, info, name) };
      } catch (error) {
        console.error(`[YouTube] ${name}:`, error.message);
        return { name, error };
      }
    }),
  );

  const failed = results.filter(({ error }) => error);
  if (failed.length === results.length) throw failed[0].error;

  return {
    results,
    errors: failed.map(({ name, error }) => ({
      channelConfigName: name,
      error: error.message,
    })),
  };
}
