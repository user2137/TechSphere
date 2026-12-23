import { logEvent } from '../utils/logger';

export interface ExtractedImage {
  imageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
}

const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)(\?.*)?$/i;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function isValidHttpUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) return undefined;
  try {
    const parsed = new URL(trimmed);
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
        'User-Agent': 'TechSphere-ImageVerifier/1.0 (+https://techsphere.news)',
      },
    });
    clearTimeout(timer);

    if (!res.ok) return false;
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

async function extractOpenGraphImage(articleUrl: string): Promise<string | undefined> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(articleUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'TechSphere-MetadataReader/1.0 (+https://techsphere.news)',
        Accept: 'text/html',
      },
    });
    clearTimeout(timer);

    if (!res.ok) return undefined;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return undefined;

    // Read only up to 48KB to inspect <head> meta tags without scraping full body
    const reader = res.body?.getReader();
    if (!reader) return undefined;
    let html = '';
    const decoder = new TextDecoder();
    while (html.length < 48000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      if (html.includes('</head>')) break;
    }
    reader.cancel().catch(() => {});

    const ogMatch =
      html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      html.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i);

    return isValidHttpUrl(ogMatch?.[1]);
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

    // 4. Open Graph og:image metadata from the original article page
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
  } catch (err) {
    logEvent('warn', 'collector', 'Image extraction failed', {
      articleUrl,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  return {};
}
