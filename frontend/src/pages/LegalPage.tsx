import { Link } from 'react-router-dom';
import { ShieldCheck, FileText, Scale, Mail, ArrowLeft } from 'lucide-react';
import { SeoHead } from '../components/SeoHead';

export type LegalDocType = 'terms' | 'privacy' | 'disclaimer' | 'contact';

const CONTACT_EMAIL = 'ahireom30@gmail.com';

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
  contact: {
    title: 'Contact & Takedown Requests',
    subtitle:
      'Reach TechSphere for copyright inquiries, attribution corrections, source removal, or general support.',
    canonicalPath: '/contact',
  },
};

export function LegalPage({ type }: LegalPageProps) {
  const meta = LEGAL_META[type];
  const Icon =
    type === 'terms'
      ? Scale
      : type === 'privacy'
        ? ShieldCheck
        : type === 'contact'
          ? Mail
          : FileText;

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

      {/* Navigation Pills between Legal Docs (Contact prioritized, zero text clipping on mobile) */}
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
        {(
          [
            { id: 'contact', path: '/contact', label: 'Contact' },
            { id: 'terms', path: '/terms', label: 'Terms & Conditions' },
            { id: 'privacy', path: '/privacy', label: 'Privacy Policy' },
            { id: 'disclaimer', path: '/disclaimer', label: 'AI & Editorial Disclaimer' },
          ] as const
        ).map((tab) => (
          <Link
            key={tab.id}
            to={tab.path}
            className={`flex items-center justify-center rounded-lg px-3 py-2 text-center text-xs font-semibold leading-tight transition-colors sm:py-1.5 sm:whitespace-nowrap ${
              type === tab.id
                ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                : 'border border-[var(--border-subtle)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]'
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
              excerpt, attribution, or image modified or removed from TechSphere, please email{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                {CONTACT_EMAIL}
              </a>
              . We will promptly review and remove or disable the content or source.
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

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              4. Privacy &amp; Data Requests
            </h2>
            <p>
              For account data, bookmark deletion, or privacy inquiries, please contact{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                {CONTACT_EMAIL}
              </a>
              .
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
              2. Images &amp; Access Restrictions
            </h2>
            <p>
              TechSphere does not rehost, modify, or redistribute copyrighted publisher images, and
              never bypasses paywalls, bot protection, authentication, or HTTP access restrictions.
              When no permitted image is available from a publisher&apos;s feed or public metadata,
              a neutral category placeholder is displayed instead.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              3. No Professional, Financial, or Legal Advice
            </h2>
            <p>
              Content published on TechSphere (including cybersecurity advisories, startup funding,
              stock/market news, and technical articles) is strictly for general informational
              purposes and does not constitute financial, investment, legal, or security advice.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              4. No Affiliation &amp; Contact for Corrections
            </h2>
            <p>
              Inclusion of any third-party publisher, RSS feed, product, or company does not imply
              endorsement or official affiliation with TechSphere or Om Ahire. For corrections,
              attribution updates, or removal requests, email{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="font-semibold text-sky-700 hover:underline dark:text-sky-400"
              >
                {CONTACT_EMAIL}
              </a>
              .
            </p>
          </section>
        </article>
      )}

      {type === 'contact' && (
        <article className="space-y-6 text-sm leading-relaxed text-[var(--text-secondary)]">
          <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-5 space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Official Contact Email
            </h2>
            <p>
              For all legal, copyright, attribution, correction, or support inquiries, please reach
              us directly at:
            </p>
            <p className="pt-1">
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
              >
                <Mail className="h-4 w-4" />
                {CONTACT_EMAIL}
              </a>
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Copyright, Attribution &amp; Content-Removal Requests
            </h2>
            <p>
              If you are a publisher or copyright holder requesting removal, correction, or updated
              attribution for an article, RSS feed, summary, or thumbnail image, please include the
              relevant TechSphere URL and original publisher URL in your email. We review and act
              on verified requests promptly.
            </p>
          </section>

          <section className="space-y-2">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              No Official Publisher Affiliation
            </h2>
            <p>
              TechSphere is an independent technology news aggregator developed by Om Ahire. It is
              not officially affiliated with, endorsed by, or sponsored by any third-party publisher
              listed on the platform.
            </p>
          </section>
        </article>
      )}
    </main>
  );
}
