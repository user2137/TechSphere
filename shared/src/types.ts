export type ArticleStatus = 'pending_review' | 'published' | 'rejected' | 'draft';

export type CredibilityTier = 'high' | 'standard' | 'review_required';

export interface ArticleTranslation {
  languageCode: string;
  title: string;
  summary: string;
  highlights: string[];
  importantFacts: string[];
  translatedAt: string;
  modelUsed?: string;
}

export interface Article {
  id: string;
  slug: string;
  canonicalUrl: string;
  originalUrl: string;
  originalTitle: string;
  originalDescription: string;
  originalLanguage: string;
  aiSummary: string;
  highlights: string[];
  importantFacts: string[];
  keywords: string[];
  entities: {
    companies: string[];
    technologies: string[];
  };
  categorySlug: string;
  categoryName: string;
  sourceId: string;
  sourceName: string;
  sourceDomain: string;
  author?: string;
  imageUrl?: string;
  imageSource?: string;
  imageAttribution?: string;
  publishedAt: string;
  collectedAt: string;
  readingTimeMinutes: number;
  status: ArticleStatus;
  isBreaking: boolean;
  isFeatured: boolean;
  isTrending: boolean;
  views: number;
  crossSourceCount: number;
  relatedSources?: string[];
  aiMetadata: {
    confidenceScore: number;
    credibilityTier: CredibilityTier;
    requiresHumanReview: boolean;
    reviewReason?: string;
    processedAt: string;
    modelUsed: string;
  };
  availableLanguages: string[];
  translations: Record<string, ArticleTranslation>;
}

export interface NewsSource {
  id: string;
  name: string;
  type: 'rss' | 'api';
  url: string;
  domain: string;
  defaultCategorySlug: string;
  language: string;
  trustedForAutoPublish: boolean;
  credibilityScore: number;
  enabled: boolean;
  lastFetchedAt?: string;
  lastStatus?: 'ok' | 'error';
  lastError?: string;
  articlesCollected: number;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: 'user' | 'admin';
  preferredLanguage: string;
  preferredCategories: string[];
  bookmarks: string[];
  readingHistory: Array<{
    articleId: string;
    slug: string;
    title: string;
    readAt: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface SystemLog {
  id: string;
  level: 'info' | 'warn' | 'error';
  service: 'collector' | 'ai' | 'translator' | 'publisher' | 'retention' | 'auth' | 'api';
  message: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export type AiQueueStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'retry_scheduled';

export interface AiQueueJob {
  id: string;
  articleId: string;
  sourceId: string;
  categorySlug: string;
  status: AiQueueStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt?: string;
  lockedAt?: string;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface DashboardStats {
  totalArticles: number;
  publishedArticles: number;
  pendingArticles: number;
  rejectedArticles: number;
  activeSources: number;
  totalSources: number;
  successfulSources?: number;
  failedSources?: number;
  translationsCached: number;
  failedJobs24h: number;
  aiCallsToday: number;
  aiQueue?: {
    pending: number;
    processing: number;
    completed: number;
    failed: number;
    retryScheduled: number;
  };
  geminiHealth?: {
    configured: boolean;
    status: 'healthy' | 'degraded' | 'circuit_open' | 'unconfigured';
    model: string;
    circuitOpen: boolean;
    lastError?: string;
  };
  automation?: {
    lastSuccessfulIngestion?: string;
    lastAiProcessingAt?: string;
    nextScheduledExecution?: string;
  };
  retention?: {
    retentionDays: number;
    lastCleanupAt?: string;
    nextScheduledCleanup?: string;
    expiredDetected: number;
    deletedPrimary: number;
    deletedSecondary: number;
    pendingRetries: number;
    lastError?: string;
    dryRun: boolean;
  };
  dailyCap?: {
    date: string;
    count: number;
    cap: number;
    remaining: number;
    counterAvailable: boolean;
    docExists: boolean;
    dbAvailable: boolean;
    publishingActiveRole: 'primary' | 'secondary';
  };
}

export interface RetentionStats {
  retentionDays: number;
  lastCleanupAt?: string;
  nextScheduledCleanup?: string;
  expiredDetected: number;
  deletedPrimary: number;
  deletedSecondary: number;
  pendingRetries: number;
  lastError?: string;
  dryRun: boolean;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  isStale?: boolean;
  servingSource?: 'primary' | 'secondary' | 'cache';
}

export interface NewsSnapshot {
  schemaVersion: 1;
  generatedAt: string;
  lastSuccessfulCollectionAt?: string;
  totalArticles: number;
  articles: Article[];
}
