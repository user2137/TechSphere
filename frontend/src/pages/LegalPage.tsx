import { Link } from 'react-router-dom';
import { ShieldCheck, FileText, Scale, ArrowLeft } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';

export type LegalDocType = 'terms' | 'privacy' | 'disclaimer';

interface LegalPageProps {
  type: LegalDocType;
}

const LEGAL_META: Record<
  LegalDocType,
  { title: string; subtitle: string; canonicalPath: string }
> = {
  terms: {
    title: 'Terms & Conditions',
    subtitle:
      'Rules, intellectual property attribution, and limitations governing your use of TechSphere.',
    canonicalPath: '/terms',
  },
  privacy: {
    title: 'Privacy Policy',
    subtitle:
      'How TechSphere handles account authentication, bookmarks, and essential browser storage.',
    canonicalPath: '/privacy',
  },
  disclaimer: {
    title: 'Editorial & AI Disclaimer',
    subtitle:
      'Important disclosures regarding automated RSS aggregation, AI summaries, and third-party reporting.',
    canonicalPath: '/disclaimer',
  },
};

export function LegalPage({ type }: LegalPageProps) {
  const meta = LEGAL_META[type];
  const Icon = type === 'terms' ? Scale : type === 'privacy' ? ShieldCheck : FileText;

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      <SeoHead
        title={meta.title}
        description={meta.subtitle}
        canonicalPath={meta.canonicalPath}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to TechSphere
          </Link>
          <div className="mt-3 flex items-center gap-2">
            <Icon className="h-5 w-5 text-sky-600 dark:text-sky-400" />
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)]">
              {meta.title}
            </h1>
          </div>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">{meta.subtitle}</p>
        </div>
        <span className="text-xs text-[var(--text-muted)]">Last updated: December 2026</span>
      </div>

      {/* Navigation Pills between Legal Docs (Single horizontal row) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar swipe-rail pb-1">
        {(
          [
            { id: 'terms', path: '/terms', label: 'Terms & Conditions' },
            { id: 'privacy', path: '/privacy', label: 'Privacy Policy' },
            { id: 'disclaimer', path: '/disclaimer', label: 'Editorial & AI Disclaimer' },
          ] as const
        ).map((tab) => (
          <Link
            key={tab.id}
            to={tab.path}
            className={`shrink-0 whitespace-nowrap snap-start rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              type === tab.id
                ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                : 'border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
            }`}
          >
            {tab.label}
          </Link>
        ))}
      </div>

      {type === 'terms' && (
        <article className="space-y-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              1. Acceptance of Terms
            </h2>
            <p>
              By accessing or using TechSphere, you agree to be bound by these Terms &amp;
              Conditions and all applicable laws. If you do not agree, please discontinue use of the
              platform.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              2. News Aggregation &amp; Third-Party Intellectual Property
            </h2>
            <p>
              TechSphere is an automated technology news aggregator and discovery index. All
              original headlines, reporting, trademarks, and source images remain the exclusive
              property of their respective third-party publishers. TechSphere provides concise
              editorial summaries for informational purposes and always attributes and links
              directly to the original publisher&apos;s article.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              3. Copyright &amp; Content Removal (DMCA / Publisher Requests)
            </h2>
            <p>
              We respect the intellectual property rights of all publishers and creators. If you are
              a copyright owner or authorized publisher representative and wish to have a feed,
              excerpt, or image modified or removed from TechSphere, please contact the platform
              administrator, and we will promptly review and remove or disable the source.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              4. Acceptable Use
            </h2>
            <p>
              You agree not to scrape, abuse, overload, or attempt unauthorized access to TechSphere
              APIs, authentication systems, or underlying infrastructure.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              5. Disclaimer of Warranties &amp; Limitation of Liability
            </h2>
            <p>
              TechSphere is provided on an &quot;AS IS&quot; and &quot;AS AVAILABLE&quot; basis
              without warranties of any kind. Neither TechSphere nor its developer (Om Ahire) shall
              be liable for any direct, indirect, incidental, or consequential damages resulting
              from reliance on aggregated summaries, third-party links, or temporary service
              interruptions.
            </p>
          </section>
        </article>
      )}

      {type === 'privacy' && (
        <article className="space-y-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              1. Information We Collect
            </h2>
            <p>
              Public browsing on TechSphere does not require registration. If you choose to sign in
              using Firebase Authentication (Email/Password or Google Sign-In), we store only your
              account identifier, display name, email address, saved bookmarks, and reading
              preferences to provide personalized features.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              2. Browser Storage &amp; Caching
            </h2>
            <p>
              TechSphere uses local browser storage solely for theme preference (light/dark mode),
              authentication session state, and temporary read-only news fallback caching during
              network or database outages. We do not sell personal data or run invasive third-party
              ad trackers.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              3. Third-Party Links
            </h2>
            <p>
              Articles link directly to external publisher websites. When you leave TechSphere to
              read a full story, the external publisher&apos;s own privacy policy and cookie
              practices apply.
            </p>
          </section>
        </article>
      )}

      {type === 'disclaimer' && (
        <article className="space-y-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              1. AI-Generated Summaries &amp; Verification
            </h2>
            <p>
              Editorial summaries, highlights, and category tags on TechSphere are assisted by
              automated AI systems (Google Gemini). While designed to summarize only facts present
              in the source feed, automated outputs may occasionally omit nuance or contain
              inaccuracies. Always verify critical details with the linked original publisher.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              2. No Professional, Financial, or Legal Advice
            </h2>
            <p>
              Content published on TechSphere (including cybersecurity advisories, startup funding,
              stock/market news, and technical articles) is strictly for general informational
              purposes and does not constitute financial, investment, legal, or security advice.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              3. No Endorsement
            </h2>
            <p>
              Inclusion of any third-party publisher, RSS feed, product, or company does not imply
              endorsement or affiliation by TechSphere or Om Ahire.
            </p>
          </section>
        </article>
      )}
    </main>
  );
}
