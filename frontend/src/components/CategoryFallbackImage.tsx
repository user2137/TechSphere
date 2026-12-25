import { useMemo } from 'react';
import {
  Cpu,
  ShieldAlert,
  Code2,
  Cloud,
  Smartphone,
  Rocket,
  Bot,
  Gamepad2,
  Globe,
  Database,
  Sparkles,
  Newspaper,
} from 'lucide-react';
import { CATEGORY_BY_SLUG } from '@techsphere/shared';

interface CategoryFallbackImageProps {
  categorySlug: string;
  categoryName: string;
  sourceName: string;
  title?: string;
  keywords?: string[];
  compact?: boolean;
  className?: string;
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  'artificial-intelligence': Cpu,
  'generative-ai': Sparkles,
  cybersecurity: ShieldAlert,
  programming: Code2,
  'software-development': Code2,
  'smartphones-gadgets': Smartphone,
  'cloud-computing': Cloud,
  robotics: Bot,
  gaming: Gamepad2,
  'internet-networking': Globe,
  'data-science': Database,
  'space-technology': Rocket,
};

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'into', 'over', 'after',
  'how', 'why', 'what', 'new', 'gets', 'more', 'your', 'about', 'are', 'was',
]);

function extractTopicChips(title?: string, keywords?: string[]): string[] {
  const fromKeywords = (keywords ?? []).filter((k) => k.trim().length > 1).slice(0, 3);
  if (fromKeywords.length >= 2) return fromKeywords;
  if (!title) return fromKeywords;
  const words = title
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP_WORDS.has(w.toLowerCase()));
  return Array.from(new Set([...fromKeywords, ...words])).slice(0, 3);
}

export function CategoryFallbackImage({
  categorySlug,
  categoryName,
  sourceName,
  title,
  keywords,
  compact = false,
  className = 'aspect-[16/10] w-full',
}: CategoryFallbackImageProps) {
  const category = CATEGORY_BY_SLUG.get(categorySlug);
  const accent = category?.accentColor || '#0284c7';
  const Icon = ICON_MAP[categorySlug] || Newspaper;

  const visual = useMemo(() => {
    const seed = hashSeed(`${categorySlug}:${title || sourceName}`);
    const hueShift = (seed % 46) - 23;
    const cx1 = 15 + (seed % 35);
    const cy1 = 18 + ((seed >> 4) % 30);
    const cx2 = 60 + ((seed >> 8) % 30);
    const cy2 = 55 + ((seed >> 12) % 32);
    const nodes = Array.from({ length: 5 }, (_, i) => ({
      x: 18 + (((seed >> (i * 3)) % 68)),
      y: 20 + (((seed >> (i * 3 + 2)) % 60)),
      r: 2.5 + ((seed >> (i + 5)) % 4),
    }));
    const chips = extractTopicChips(title, keywords);
    return { hueShift, cx1, cy1, cx2, cy2, nodes, chips };
  }, [categorySlug, title, sourceName, keywords]);

  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden bg-slate-950 text-white ${
        compact ? 'items-center justify-center p-2' : 'p-4'
      } ${className}`}
      style={{
        backgroundImage: [
          `radial-gradient(circle at ${visual.cx1}% ${visual.cy1}%, ${accent}55, transparent 58%)`,
          `radial-gradient(circle at ${visual.cx2}% ${visual.cy2}%, #38bdf833, transparent 55%)`,
          `linear-gradient(${135 + visual.hueShift}deg, #0f172a 0%, #1e293b 55%, #090d16 100%)`,
        ].join(', '),
      }}
    >
      {/* Unique per-article geometric network SVG */}
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
      >
        <defs>
          <pattern id={`grid-${categorySlug}`} width="12" height="12" patternUnits="userSpaceOnUse">
            <path d="M 12 0 L 0 0 0 12" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="0.35" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill={`url(#grid-${categorySlug})`} />
        {visual.nodes.map((node, idx) => {
          const next = visual.nodes[(idx + 1) % visual.nodes.length];
          return (
            <g key={idx}>
              <line
                x1={node.x}
                y1={node.y}
                x2={next.x}
                y2={next.y}
                stroke={accent}
                strokeWidth="0.6"
                strokeOpacity="0.7"
              />
              <circle cx={node.x} cy={node.y} r={node.r * 0.55} fill="#ffffff" fillOpacity="0.75" />
            </g>
          );
        })}
      </svg>

      {compact ? (
        <div
          className="relative z-10 flex h-8 w-8 items-center justify-center rounded-lg text-white shadow-md ring-1 ring-white/20"
          style={{ backgroundColor: accent }}
        >
          <Icon className="h-4 w-4" />
        </div>
      ) : (
        <>
          <div className="relative z-10 flex items-center justify-between gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white shadow-sm ring-1 ring-white/15"
              style={{ backgroundColor: `${accent}cc` }}
            >
              <Icon className="h-3 w-3" />
              {categoryName}
            </span>
            <span className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-200 backdrop-blur-sm">
              {sourceName}
            </span>
          </div>

          <div className="relative z-10 my-auto py-2 text-start">
            {title && (
              <p className="line-clamp-2 text-sm font-bold leading-snug text-white drop-shadow-sm">
                {title}
              </p>
            )}
          </div>

          {visual.chips.length > 0 && (
            <div className="relative z-10 flex flex-wrap gap-1.5">
              {visual.chips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-slate-100 backdrop-blur-sm"
                >
                  {chip}
                </span>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
