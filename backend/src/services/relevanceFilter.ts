export interface RelevanceCheckResult {
  relevant: boolean;
  reason?: string;
}

const STRONG_IT_TECH_REGEX =
  /\b(ai|artificial intelligence|machine learning|deep learning|llm|generative ai|chatgpt|claude|gemini|openai|anthropic|nvidia|amd|intel|qualcomm|tsmc|arm|risc-v|semiconductor|chip|gpu|cpu|npu|cybersecurity|ransomware|malware|vulnerability|cve-|zero-day|phishing|breach|encryption|firewall|kubernetes|docker|cloud|aws|azure|gcp|serverless|devops|ci\/cd|linux|ubuntu|kernel|open source|github|gitlab|programming|developer|software|typescript|javascript|python|rust|golang|java|compiler|database|postgresql|sql|nosql|redis|api|microservices|networking|5g|6g|dns|bgp|wifi|wi-fi|robotics|autonomous|quantum computing|data science|analytics|startup|saas|enterprise|iphone|android|pixel|macbook|apple|microsoft|google|meta|amazon)\b/i;

const NON_TECH_ENTERTAINMENT_REGEX =
  /\b(box office|movie review|film review|tv show|season \d+|episode \d+|celebrity|kardashian|horoscope|astrology|zodiac|recipe|cooking|weight loss|cricket|football|soccer|nba|nfl|premier league|wordle|crossword|walkthrough|boss guide|tier list|romance|dating app tips|fashion week)\b/i;

const GAMING_TECH_SIGNAL_REGEX =
  /\b(gpu|rtx|radeon|dlss|fsr|ray tracing|unreal engine|unity|godot|game engine|steam deck|proton|linux|vulkan|directx|cloud gaming|nvidia|amd|intel|playstation \d|xbox|nintendo switch|vr|ar|headset|anti-cheat|drm|cybersecurity|breach|ai npc|ai-generated|console hardware|chip|frame rate|benchmark)\b/i;

const CORE_IT_CATEGORIES = new Set([
  'artificial-intelligence',
  'generative-ai',
  'cybersecurity',
  'programming',
  'software-development',
  'cloud-computing',
  'operating-systems',
  'internet-networking',
  'data-science',
]);

/**
 * Deterministic pre-AI filter to ensure TechSphere only ingests and processes
 * genuine IT, software, hardware, cybersecurity, AI, cloud, and frontier tech news.
 */
export function evaluateTechRelevance(
  title: string,
  description: string,
  sourceCategorySlug: string
): RelevanceCheckResult {
  const text = `${title} ${description}`.trim();
  if (!text || title.trim().length < 8) {
    return { relevant: false, reason: 'Empty or too-short title' };
  }

  const hasStrongItSignal = STRONG_IT_TECH_REGEX.test(text);
  const hasNonTechEntertainment = NON_TECH_ENTERTAINMENT_REGEX.test(text);

  if (hasNonTechEntertainment && !hasStrongItSignal) {
    return { relevant: false, reason: 'Filtered non-IT entertainment/lifestyle content' };
  }

  if (sourceCategorySlug === 'gaming') {
    if (!GAMING_TECH_SIGNAL_REGEX.test(text) && !hasStrongItSignal) {
      return { relevant: false, reason: 'Filtered non-technical gaming content' };
    }
  }

  if (CORE_IT_CATEGORIES.has(sourceCategorySlug)) {
    return { relevant: true };
  }

  // For general tech, startups, science, space, gadgets: require at least a tech/science/business signal
  if (hasStrongItSignal) {
    return { relevant: true };
  }

  if (sourceCategorySlug === 'space-technology' || sourceCategorySlug === 'robotics') {
    if (/\b(space|satellite|rocket|orbit|nasa|esa|isro|spacex|robot|drone|sensor|actuator|autonomous)\b/i.test(text)) {
      return { relevant: true };
    }
  }

  if (sourceCategorySlug === 'science-innovation') {
    if (/\b(quantum|battery|fusion|energy|material|graphene|photonics|laser|biotech|crispr|compute|superconductor|telescope|physics)\b/i.test(text)) {
      return { relevant: true };
    }
    return { relevant: false, reason: 'Filtered general science story without tech/engineering signal' };
  }

  // For general 'technology', 'smartphones-gadgets', 'startups-business'
  if (/\b(tech|digital|app|device|smartphone|laptop|tablet|wearable|funding|valuation|ipo|acquisition|antitrust|regulation|telecom|broadband|ev|electric vehicle|battery)\b/i.test(text)) {
    return { relevant: true };
  }

  return { relevant: false, reason: 'No strong IT/technology relevance signal detected' };
}
