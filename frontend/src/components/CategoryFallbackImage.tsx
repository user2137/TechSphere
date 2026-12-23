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

export function CategoryFallbackImage({
  categorySlug,
  categoryName,
  sourceName,
  className = 'aspect-[16/10] w-full',
}: CategoryFallbackImageProps) {
  const category = CATEGORY_BY_SLUG.get(categorySlug);
  const accent = category?.accentColor || '#0284c7';
  const Icon = ICON_MAP[categorySlug] || Newspaper;

  return (
    <div
      className={`relative flex flex-col items-center justify-center overflow-hidden bg-[var(--bg-muted)] p-4 text-center ${className}`}
      style={{
        backgroundImage: `radial-gradient(circle at 20% 20%, ${accent}22, transparent 60%)`,
      }}
    >
      <div
        className="flex h-12 w-12 items-center justify-center rounded-xl text-white shadow-sm"
        style={{ backgroundColor: accent }}
      >
        <Icon className="h-6 w-6" />
      </div>
      <span className="mt-2.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text-primary)]">
        {categoryName}
      </span>
      <span className="mt-0.5 text-[10px] text-[var(--text-muted)]">{sourceName}</span>
    </div>
  );
}
