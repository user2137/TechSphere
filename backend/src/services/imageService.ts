import { logEvent } from '../utils/logger';

export interface ExtractedImage {
  imageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
}

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|avif|gif)(\?.*)?$/i;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/gif',
]);

function decodeUrlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&#x2f;/gi, '/')
    .replace(/&#38;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();
}

function isValidHttpUrl(raw?: string, baseUrl?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = decodeUrlEntities(raw);
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const parsed = baseUrl ? new URL(trimmed, baseUrl) : new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function parseFirstSrcsetUrl(srcset?: string): string | undefined {
  if (!srcset) return undefined;
  const parts = srcset
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  // Prefer the last (usually largest) candidate
  const last = parts[parts.length - 1];
  return last ? last.split(/\s+/)[0] : undefined;
}

async function verifyImageAvailable(url: string, referer?: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    };
    if (referer) {
      headers.Referer = referer;
    }
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      headers,
    });
    clearTimeout(timer);

    if (res.status === 404 || res.status === 410) return false;
    // Many CDNs block HEAD requests or require browser headers; keep real image URLs
    if (
      res.status === 400 ||
      res.status === 401 ||
      res.status === 403 ||
      res.status === 405 ||
      res.status === 406 ||
      res.status === 429
    ) {
      return true;
    }
    if (!res.ok) return ALLOWED_IMAGE_EXTENSIONS.test(url);
    const contentType = (res.headers.get('content-type') || '').toLowerCase().split(';')[0].trim();
    if (contentType && !ALLOWED_MIME_TYPES.has(contentType) && !contentType.startsWith('image/')) {
      return false;
    }
    return true;
  } catch {
    // Some CDNs drop HEAD connections; allow valid image URLs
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
      tag.match(/\bdata-lazy-src=["']([^"']+)["']/i) ||
      tag.match(/\bdata-src=["']([^"']+)["']/i) ||
      tag.match(/\bdata-original=["']([^"']+)["']/i) ||
      tag.match(/\bsrc=["']([^"']+)["']/i);
    const srcsetMatch =
      tag.match(/\bdata-srcset=["']([^"']+)["']/i) ||
      tag.match(/\bsrcset=["']([^"']+)["']/i);
    const rawCandidate = srcMatch?.[1] || parseFirstSrcsetUrl(srcsetMatch?.[1]);
    const candidate = isValidHttpUrl(rawCandidate, articleUrl);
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
      const topItems = Array.isArray(data) ? data : [data];
      const items: Array<Record<string, unknown>> = [];
      for (const entry of topItems) {
        if (!entry || typeof entry !== 'object') continue;
        items.push(entry as Record<string, unknown>);
        const graph = (entry as { '@graph'?: unknown[] })['@graph'];
        if (Array.isArray(graph)) {
          for (const node of graph) {
            if (node && typeof node === 'object') {
              items.push(node as Record<string, unknown>);
            }
          }
        }
      }
      for (const item of items) {
        const img = item?.image ?? item?.thumbnailUrl;
        const rawUrl =
          typeof img === 'string'
            ? img
            : Array.isArray(img)
              ? typeof img[0] === 'string'
                ? img[0]
                : (img[0] as { url?: string } | undefined)?.url
              : (img as { url?: string } | undefined)?.url;
        const valid = isValidHttpUrl(rawUrl, articleUrl);
        if (valid && !IGNORED_PAGE_IMG_REGEX.test(valid)) return valid;
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return undefined;
}

function extractMetaImage(html: string, articleUrl: string): string | undefined {
  const ogMatch =
    html.match(/<meta[^>]+property=["']og:image(?::secure_url|:url)?["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url|:url)?["']/i) ||
    html.match(/<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i) ||
    html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i);

  const metaImg = isValidHttpUrl(ogMatch?.[1], articleUrl);
  if (metaImg && !IGNORED_PAGE_IMG_REGEX.test(metaImg)) return metaImg;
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
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    clearTimeout(timer);

    if (!res.ok) return undefined;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return undefined;

    // Read up to 350KB, stopping early if og:image/twitter:image is already found in <head>
    const reader = res.body?.getReader();
    if (!reader) return undefined;
    let html = '';
    const decoder = new TextDecoder();
    while (html.length < 350000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      if (html.includes('</head>')) {
        const earlyMeta = extractMetaImage(html, articleUrl);
        if (earlyMeta) {
          reader.cancel().catch(() => {});
          return earlyMeta;
        }
      }
    }
    reader.cancel().catch(() => {});

    const metaImg = extractMetaImage(html, articleUrl);
    if (metaImg) return metaImg;

    const jsonLdImg = extractJsonLdImage(html, articleUrl);
    if (jsonLdImg) return jsonLdImg;

    return extractBodyArticleImage(html, articleUrl);
  } catch {
    return undefined;
  }
}

function getMediaUrl(node: unknown): string | undefined {
  if (!node) return undefined;
  if (Array.isArray(node)) {
    for (const entry of node) {
      const url = getMediaUrl(entry);
      if (url) return url;
    }
    return undefined;
  }
  const obj = node as { $?: { url?: string; href?: string }; url?: string; href?: string };
  return obj?.$?.url || obj?.$?.href || obj?.url || obj?.href;
}

function getRssCandidate(item: Record<string, unknown>, articleUrl?: string): { url: string; via: string } | null {
  // 1. RSS media:content
  const validMc = isValidHttpUrl(getMediaUrl(item['media:content']), articleUrl);
  if (validMc) return { url: validMc, via: 'rss:media:content' };

  // 2. RSS media:thumbnail
  const validMt = isValidHttpUrl(getMediaUrl(item['media:thumbnail']), articleUrl);
  if (validMt) return { url: validMt, via: 'rss:media:thumbnail' };

  // 3. RSS media:group (nested media:content / media:thumbnail)
  const mediaGroup = item['media:group'] as Record<string, unknown> | undefined;
  if (mediaGroup && typeof mediaGroup === 'object') {
    const groupMc = isValidHttpUrl(getMediaUrl(mediaGroup['media:content']), articleUrl);
    if (groupMc) return { url: groupMc, via: 'rss:media:group:content' };
    const groupMt = isValidHttpUrl(getMediaUrl(mediaGroup['media:thumbnail']), articleUrl);
    if (groupMt) return { url: groupMt, via: 'rss:media:group:thumbnail' };
  }

  // 4. RSS enclosure
  const enclosure = item.enclosure as { url?: string; type?: string } | undefined;
  const validEnc = isValidHttpUrl(enclosure?.url, articleUrl);
  if (validEnc && (!enclosure?.type || enclosure.type.startsWith('image/'))) {
    return { url: validEnc, via: 'rss:enclosure' };
  }

  // 5. itunes:image
  const validItunes = isValidHttpUrl(getMediaUrl(item['itunes:image']), articleUrl);
  if (validItunes) return { url: validItunes, via: 'rss:itunes:image' };

  return null;
}

function getRssInlineImage(item: Record<string, unknown>, articleUrl?: string): { url: string; via: string } | null {
  const htmlFields = [item['content:encoded'], item.content, item.summary, item.description];
  for (const field of htmlFields) {
    if (typeof field !== 'string') continue;
    const imgTags = Array.from(field.matchAll(/<img\b[^>]*>/gi));
    for (const match of imgTags) {
      const tag = match[0];
      const srcMatch =
        tag.match(/\bdata-lazy-src=["']([^"']+)["']/i) ||
        tag.match(/\bdata-src=["']([^"']+)["']/i) ||
        tag.match(/\bsrc=["']([^"']+)["']/i);
      const srcsetMatch = tag.match(/\bsrcset=["']([^"']+)["']/i);
      const validInline = isValidHttpUrl(srcMatch?.[1] || parseFirstSrcsetUrl(srcsetMatch?.[1]), articleUrl);
      if (validInline && !IGNORED_PAGE_IMG_REGEX.test(validInline)) {
        return { url: validInline, via: 'rss:inline-img' };
      }
    }
  }
  return null;
}

export async function extractArticleImage(
  rssItem: Record<string, unknown>,
  articleUrl: string,
  sourceName: string
): Promise<ExtractedImage> {
  let referer: string | undefined;
  try {
    referer = new URL(articleUrl).origin + '/';
  } catch {
    referer = undefined;
  }

  try {
    const rssCandidate = getRssCandidate(rssItem, articleUrl);
    if (rssCandidate) {
      const ok = await verifyImageAvailable(rssCandidate.url, referer);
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
      const ok = await verifyImageAvailable(ogUrl, referer);
      if (ok) {
        return {
          imageUrl: ogUrl,
          imageSource: 'opengraph:og:image',
          imageAttribution: `Image via ${sourceName}`,
        };
      }
    }

    // 5. Fallback to inline <img> inside RSS HTML body only if no featured/og image was found
    const inlineCandidate = getRssInlineImage(rssItem, articleUrl);
    if (inlineCandidate) {
      const ok = await verifyImageAvailable(inlineCandidate.url, referer);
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
