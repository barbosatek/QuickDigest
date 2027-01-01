const YOUTUBE_WATCH_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
const YOUTUBE_VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function pageKey(url: string | undefined): string {
  if (!url) {
    return "";
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  const base = `${parsed.origin}${parsed.pathname}`;
  if (YOUTUBE_WATCH_HOSTS.has(parsed.hostname) && parsed.pathname === "/watch") {
    const videoId = parsed.searchParams.get("v");
    if (videoId && YOUTUBE_VIDEO_ID_PATTERN.test(videoId)) {
      return `${base}?v=${videoId}`;
    }
  }
  return base;
}
