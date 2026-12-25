import { logEvent } from '../utils/logger';

export interface ExtractedImage {
  imageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
}

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)(\?.*)?$/i;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function isValidHttpUrl(raw?: string, baseUrl?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

async function verifyImageAvailable(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    });
    clearTimeout(timer);

    if (res.status === 404 || res.status === 410) return false;
    if (res.status === 403 || res.status === 405) return true;
    if (!res.ok) return ALLOWED_IMAGE_EXTENSIONS.test(url);
    const contentType = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (contentType && !ALLOWED_MIME_TYPES.has(contentType) && !contentType.startsWith('image/')) {
      return false;
    }
    return true;
  } catch {
    // Some CDNs block HEAD requests; allow if URL has an explicit valid image extension
    return ALLOWED_IMAGE_EXTENSIONS.test(url);
  }
}

const IGNORED_PAGE_IMG_REGEX =
  /(logo|icon|avatar|favicon|sprite|pixel|tracker|1x1|spacer|badge|button|emoji|(?:^|[/._-])ads?(?:[/._-]|$)|doubleclick|gravatar|\.svg(\?|$))/i;

function extractBodyArticleImage(html: string, articleUrl: string): string | undefined {
  // Prefer images inside <article> or <main> first, then fall back to full HTML
  const articleScope =
    html.match(/<article\b[\s\S]*?<\/article>/i)?.[0] ||
    html.match(/<main\b[\s\S]*?<\/main>/i)?.[0] ||
    html;

  const imgTags = Array.from(articleScope.matchAll(/<img\b[^>]*>/gi));
  for (const match of imgTags) {
    const tag = match[0];
    const srcMatch =
      tag.match(/\bdata-src=["']([^"']+)["']/i) ||
      tag.match(/\bsrc=["']([^"']+)["']/i);
    const candidate = isValidHttpUrl(srcMatch?.[1], articleUrl);
    if (!candidate || IGNORED_PAGE_IMG_REGEX.test(candidate)) continue;

    // Skip obvious tiny thumbnails via width/height attributes if present
    const widthMatch = tag.match(/\bwidth=["']?(\d+)/i);
    const heightMatch = tag.match(/\bheight=["']?(\d+)/i);
    if (widthMatch && Number(widthMatch[1]) < 150) continue;
    if (heightMatch && Number(heightMatch[1]) < 100) continue;

    return candidate;
  }
  return undefined;
}

function extractJsonLdImage(html: string, articleUrl: string): string | undefined {
  const scripts = Array.from(
    html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
  );
  for (const match of scripts) {
    try {
      const data = JSON.parse(match[1].trim());
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        const img = item?.image ?? item?.thumbnailUrl;
        const rawUrl =
          typeof img === 'string'
            ? img
            : Array.isArray(img)
              ? typeof img[0] === 'string'
                ? img[0]
                : img[0]?.url
              : img?.url;
        const valid = isValidHttpUrl(rawUrl, articleUrl);
        if (valid && !IGNORED_PAGE_IMG_REGEX.test(valid)) return valid;
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return undefined;
}

async function extractOpenGraphImage(articleUrl: string): Promise<string | undefined> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const res = await fetch(articleUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timer);

    if (!res.ok) return undefined;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return undefined;

    // Read up to 160KB so we can inspect <head> meta tags, JSON-LD, and <article> body images
    const reader = res.body?.getReader();
    if (!reader) return undefined;
    let html = '';
    const decoder = new TextDecoder();
    while (html.length < 160000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
    }
    reader.cancel().catch(() => {});

    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["']/i) ||
      html.match(/<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i) ||
      html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i);

    const metaImg = isValidHttpUrl(ogMatch?.[1], articleUrl);
    if (metaImg && !IGNORED_PAGE_IMG_REGEX.test(metaImg)) return metaImg;

    const jsonLdImg = extractJsonLdImage(html, articleUrl);
    if (jsonLdImg) return jsonLdImg;

    return extractBodyArticleImage(html, articleUrl);
  } catch {
    return undefined;
  }
}

function getRssCandidate(item: Record<string, unknown>): { url: string; via: string } | null {
  // 1. RSS media:content
  const mediaContent = item['media:content'] as
    | { $?: { url?: string } }
    | Array<{ $?: { url?: string } }>
    | undefined;
  const mcUrl = Array.isArray(mediaContent) ? mediaContent[0]?.$?.url : mediaContent?.$?.url;
  const validMc = isValidHttpUrl(mcUrl);
  if (validMc) return { url: validMc, via: 'rss:media:content' };

  // 2. RSS media:thumbnail
  const mediaThumb = item['media:thumbnail'] as
    | { $?: { url?: string } }
    | Array<{ $?: { url?: string } }>
    | undefined;
  const mtUrl = Array.isArray(mediaThumb) ? mediaThumb[0]?.$?.url : mediaThumb?.$?.url;
  const validMt = isValidHttpUrl(mtUrl);
  if (validMt) return { url: validMt, via: 'rss:media:thumbnail' };

  // 3. RSS enclosure
  const enclosure = item.enclosure as { url?: string; type?: string } | undefined;
  const validEnc = isValidHttpUrl(enclosure?.url);
  if (validEnc && (!enclosure?.type || enclosure.type.startsWith('image/'))) {
    return { url: validEnc, via: 'rss:enclosure' };
  }

  return null;
}

function getRssInlineImage(item: Record<string, unknown>): { url: string; via: string } | null {
  const htmlFields = [item['content:encoded'], item.content, item.description];
  for (const field of htmlFields) {
    if (typeof field !== 'string') continue;
    const imgMatch = field.match(/<img[^>]+src=["']([^"']+)["']/i);
    const validInline = isValidHttpUrl(imgMatch?.[1]);
    if (validInline && !/pixel|tracker|1x1|spacer/i.test(validInline)) {
      return { url: validInline, via: 'rss:inline-img' };
    }
  }
  return null;
}

export async function extractArticleImage(
  rssItem: Record<string, unknown>,
  articleUrl: string,
  sourceName: string
): Promise<ExtractedImage> {
  try {
    const rssCandidate = getRssCandidate(rssItem);
    if (rssCandidate) {
      const ok = await verifyImageAvailable(rssCandidate.url);
      if (ok) {
        return {
          imageUrl: rssCandidate.url,
          imageSource: rssCandidate.via,
          imageAttribution: `Image via ${sourceName}`,
        };
      }
    }

    // 4. Open Graph og:image metadata from the original article page (actual featured image)
    const ogUrl = await extractOpenGraphImage(articleUrl);
    if (ogUrl) {
      const ok = await verifyImageAvailable(ogUrl);
      if (ok) {
        return {
          imageUrl: ogUrl,
          imageSource: 'opengraph:og:image',
          imageAttribution: `Image via ${sourceName}`,
        };
      }
    }

    // 5. Fallback to inline <img> inside RSS HTML body only if no featured/og image was found
    const inlineCandidate = getRssInlineImage(rssItem);
    if (inlineCandidate) {
      const ok = await verifyImageAvailable(inlineCandidate.url);
      if (ok) {
        return {
          imageUrl: inlineCandidate.url,
          imageSource: inlineCandidate.via,
          imageAttribution: `Image via ${sourceName}`,
        };
      }
    }
  } catch (err) {
    logEvent('warn', 'collector', 'Image extraction failed', {
      articleUrl,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return {};
}
