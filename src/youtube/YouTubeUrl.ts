export const YOUTUBE_WATCH_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com"]);
export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function videoIdFrom(url: string | undefined): string | null {
  if (!url) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return null;
  }

  if (parsed.hostname === "youtu.be") {
    const segments = parsed.pathname.split("/").filter((s) => s.length > 0);
    if (segments.length !== 1) {
      return null;
    }
    const seg = segments[0];
    return VIDEO_ID_PATTERN.test(seg) ? seg : null;
  }

  if (YOUTUBE_WATCH_HOSTS.has(parsed.hostname) && parsed.pathname === "/watch") {
    const id = parsed.searchParams.get("v");
    return id && VIDEO_ID_PATTERN.test(id) ? id : null;
  }

  return null;
}

export function isYouTubeVideoUrl(url: string | undefined): boolean {
  return videoIdFrom(url) !== null;
}
