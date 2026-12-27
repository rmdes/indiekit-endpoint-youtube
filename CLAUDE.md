# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is an Indiekit plugin that adds a YouTube channel endpoint. It displays latest videos and live streaming status from YouTube channels (supports both single and multiple channels), with an admin dashboard and public JSON API endpoints.

## Development

This is an ESM module with no build step. Install dependencies with `npm install`.

Run the tests with `npm test`. They use a stand-in for the YouTube API, so no key is needed.

## Architecture

**Plugin Entry Point** (`index.js`):
- Exports a `YouTubeEndpoint` class that Indiekit loads as a plugin
- Registers protected routes (admin dashboard) and public routes (JSON API)
- Stores configuration in `Indiekit.config.application.youtubeConfig` for controller access
- Registers navigation items and shortcuts in Indiekit's UI
- Supports both single channel (backward compatible) and multi-channel mode

**YouTube API Client** (`lib/youtube-client.js`):
- Handles all YouTube Data API v3 interactions
- Every answer is cached by address, in a module-level map shared by all clients, as each request makes its own client. The map holds promises, so simultaneous requests share one answer. Failures are not kept.
- Each caller says how old an answer may be: channel info 24 hours, list of videos `cacheTtl`, details of videos `cacheTtl` or `liveCacheTtl`, search 15 minutes
- Always asks for 50 videos and slices, so `?limit=` cannot be used to spend quota
- Errors are thrown with YouTube's status. Never turn them into an empty list: a site build would publish an empty page
- Two live status methods: `getLiveStatus()` (searches) and `getLiveStatusEfficient()` (reads the latest videos)
- Channel resolution: accepts either `channelId` (UC...) or `channelHandle` (@username)
  - `channelHandle` is resolved via `forHandle` API parameter (removes @ prefix automatically)

**Channels** (`lib/channels.js`):
- `getChannels()` reads either configuration mode, `askChannels()` asks all channels and reports those that failed. It throws only if all failed

**Controllers** (`lib/controllers/`):
- `dashboard.js` - Admin page rendering, multi-channel display, cache refresh via POST
- `videos.js` - `/api/videos` JSON endpoint (supports multi-channel aggregation)
- `channel.js` - `/api/channel` JSON endpoint (returns array for multi-channel mode)
- `live.js` - `/api/live` JSON endpoint with efficient vs full search modes (`?full=true`)
- All controllers support both single-channel (backward compatible) and multi-channel modes
- Multi-channel responses include both aggregated data and per-channel breakdowns

**Views/Templates**:
- `views/youtube.njk` - Admin dashboard template with multi-channel support
- `includes/@indiekit-endpoint-youtube-widget.njk` - Homepage widget for Indiekit admin
- `includes/@indiekit-endpoint-youtube-live.njk` - Reusable live status partial
- `includes/@indiekit-endpoint-youtube-videos.njk` - Reusable video list partial (compact)

**Locales**:
- `locales/en.json` - English translations for all UI strings

## Configuration Modes

### Single Channel (Backward Compatible)
```javascript
{
  channelId: "UC...",
  // OR
  channelHandle: "@username"
}
```

### Multi-Channel
```javascript
{
  channels: [
    { id: "UC...", name: "Channel 1" },
    { handle: "@username", name: "Channel 2" }
  ]
}
```

## API Response Shapes

**Single channel mode**: Flat responses (e.g., `{ videos: [...] }`)

**Multi-channel mode**: Includes both aggregated flat data (for backward compat) and per-channel breakdowns (e.g., `{ videos: [...], videosByChannel: {...} }`)

## API Quota Considerations

- `channels.list`, `playlistItems.list`, `videos.list`: 1 unit each, of 10,000 a day
- `search.list`: a separate allowance of 100 requests a day (only used by `?full=true`)

With default caching one channel takes at most about 1,750 units a day: 1,440 for video details each minute, 288 for the playlist every 5 minutes, and channel info.

## Routes

**Protected (require auth)**:
- `GET /youtube/` - Dashboard
- `POST /youtube/refresh` - Clear cache and refetch data (returns JSON)

**Public JSON API**:
- `GET /youtube/api/videos?limit=N` - Latest videos
- `GET /youtube/api/channel` - Channel info
- `GET /youtube/api/live?full=true` - Live status (efficient by default, add `?full=true` for search API)
