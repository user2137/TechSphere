export function CardSkeleton() {
  return (
    <div className="animate-pulse overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-secondary)]">
      <div className="aspect-[16/10] bg-[var(--bg-muted)]" />
      <div className="p-4 space-y-3">
        <div className="h-3 w-24 rounded bg-[var(--bg-muted)]" />
        <div className="h-5 w-full rounded bg-[var(--bg-muted)]" />
        <div className="h-5 w-3/4 rounded bg-[var(--bg-muted)]" />
        <div className="space-y-1.5 pt-1">
          <div className="h-3 w-full rounded bg-[var(--bg-muted)]" />
          <div className="h-3 w-5/6 rounded bg-[var(--bg-muted)]" />
        </div>
      </div>
    </div>
  );
}

export function FeedSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, idx) => (
        <CardSkeleton key={idx} />
      ))}
    </div>
  );
}
