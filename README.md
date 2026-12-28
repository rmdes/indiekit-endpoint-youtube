# @rmdes/indiekit-endpoint-youtube

[YouTube](https://www.youtube.com) channel endpoint for Indiekit. Collect the latest videos of one or more channels, and whether they are live, and publish them as data.

The plug-in collects and publishes. It does not add a page to your website: your theme does that, whatever it is built with. See [Show it on your website](#show-it-on-your-website).

The data is public: anyone who knows the address can read it. It only holds what YouTube shows to everyone.

## Installation

```bash
npm install @rmdes/indiekit-endpoint-youtube
```

## Configuration

Add to your `indiekit.config.js`:

```javascript
export default {
  plugins: ["@rmdes/indiekit-endpoint-youtube"],
  "@rmdes/indiekit-endpoint-youtube": {
    channelHandle: "@your-channel",
  },
};
```

Or, for several channels:

```javascript
export default {
  plugins: ["@rmdes/indiekit-endpoint-youtube"],
  "@rmdes/indiekit-endpoint-youtube": {
    channels: [
      { handle: "@your-channel", name: "Main channel" },
      { id: "UC…" },
    ],
  },
};
```

| Option | Type | Description |
| :--- | :--- | :--- |
| `apiKey` | `string` | YouTube Data API key. **Required**, defaults to the `YOUTUBE_API_KEY` environment variable. Keep it there, not in the configuration file. |
| `channelHandle` | `string` | Handle of your channel, like `@your-channel`. **Required** without `channelId` or `channels`, defaults to the `YOUTUBE_CHANNEL_HANDLE` environment variable. |
| `channelId` | `string` | ID of your channel, which starts with `UC`, in place of its handle. Defaults to the `YOUTUBE_CHANNEL_ID` environment variable. |
| `channels` | `Array` | Several channels, each with a `handle` or an `id`, and a `name` if it should not be the channel’s title. _Optional_, replaces the two options above. |
| `mountPath` | `string` | Path to the plug-in. _Optional_, defaults to `/youtube`. |
| `limits` | `object` | How many `videos` to return. _Optional_, defaults to `{ videos: 10 }`. |
| `cacheTtl` | `number` | How long to keep the list of videos, in milliseconds. _Optional_, defaults to `300000` (5 minutes). |
| `liveCacheTtl` | `number` | How long to keep the live status, in milliseconds. _Optional_, defaults to `60000` (1 minute). |

To get an API key, which is free:

1. Go to the [Google Cloud console](https://console.cloud.google.com/) and create a project
2. Enable **YouTube Data API v3** for it
3. Go to **Credentials**, then **Create credentials**, then **API key**
4. Restrict the key to YouTube Data API v3

## Requirements

- **Indiekit:** `>=1.0.0-beta.25`
- **Database:** not needed
- **Node.js:** `>=22.1`

## Data

| Address | Contents |
| :--- | :--- |
| `/youtube/api/videos?limit=10` | `videos`: latest videos, up to 50 |
| `/youtube/api/channel` | `channel`: title, description, picture and numbers of subscribers, videos and views |
| `/youtube/api/live` | `isLive`, `isUpcoming`, and `stream`: the stream that is live or, failing that, scheduled |
| `/youtube/api/live?full=true` | The same, by searching YouTube. Finds a stream that is not among the latest 50 videos, but not a scheduled one, and may be 15 minutes old |

With several channels, `videos` holds the latest of all of them, and `videosByChannel` those of each. `/channel` adds `channels`, and `/live` adds `liveStatuses`.

When YouTube refuses a request, the answer is an error status, so that a site build stops instead of publishing an empty page. With several channels that only happens if all of them fail: otherwise, `errors` names those that did.

### Quota

YouTube allows 10,000 units a day, and the plug-in keeps answers so that visitors cannot use them up. With the default options, one channel takes at most about 1,750 units a day. Searching has an allowance of its own, of 100 requests a day: `?full=true` takes at most 96 for one channel, so with several channels it can run out.

## Show it on your website

Read the data when your site builds, and rebuild it on a schedule: uploading a video does not trigger a build the way publishing a post does. Replace `https://indiekit.example` with the address of your Indiekit server.

The examples put the page at `/videos/`. If Indiekit and your website share one domain, `/youtube` belongs to the plug-in. If your website already has a page at `/videos/`, choose another address.

### Eleventy

`_data/youtube.js`:

```js
export default async function () {
  const response = await fetch("https://indiekit.example/youtube/api/videos");
  if (!response.ok) throw new Error(`YouTube: ${response.status}`);
  return response.json();
}
```

`videos.njk`, in your content directory:

```njk
---
title: Videos
permalink: /videos/
---
<ul>
{% for item in youtube.videos %}
  <li>
    <a href="{{ item.url }}">{{ item.title }}</a>
    {{ item.durationFormatted }}
  </li>
{% endfor %}
</ul>
```

### Hugo

`content/videos.md`:

```md
---
title: Videos
layout: videos
---
```

`layouts/_default/videos.html`:

```go-html-template
{{ define "main" }}
{{ $url := "https://indiekit.example/youtube/api/videos" }}
{{ with try (resources.GetRemote $url) }}
  {{ with .Err }}
    {{ errorf "YouTube: %s" . }}
  {{ else with .Value }}
    {{ $data := . | transform.Unmarshal (dict "format" "json") }}
    <ul>
    {{ range $data.videos }}
      <li>
        <a href="{{ .url }}">{{ .title }}</a>
        {{ .durationFormatted }}
      </li>
    {{ end }}
    </ul>
  {{ else }}
    {{ errorf "YouTube: nothing at %s" $url }}
  {{ end }}
{{ end }}
{{ end }}
```

Hugo keeps what it downloads: build with `--ignoreCache`, or set `maxAge` for `getresource` under [caches](https://gohugo.io/configuration/caches/).

Hugo does not read from `localhost` or a private address by default. To try this with Indiekit on your own machine, allow its address:

```sh
HUGO_SECURITY_HTTP_URLS='^http://localhost:3000/' hugo --ignoreCache
```

### Jekyll

Jekyll cannot read an address itself. Download the file before each build:

```sh
curl -fsS https://indiekit.example/youtube/api/videos -o _data/youtube.json
```

`videos.html`:

```liquid
---
title: Videos
permalink: /videos/
---
<ul>
{% for item in site.data.youtube.videos %}
  <li>
    <a href="{{ item.url }}">{{ item.title | escape }}</a>
    {{ item.durationFormatted }}
  </li>
{% endfor %}
</ul>
```

## License

MIT
