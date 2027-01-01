import { VIDEO_ID_PATTERN, YOUTUBE_WATCH_HOSTS } from "../youtube/YouTubeUrl";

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
    if (videoId && VIDEO_ID_PATTERN.test(videoId)) {
      return `${base}?v=${videoId}`;
    }
  }
  return base;
}
