export interface LanguageConfig {
  code: string;
  name: string;
  nativeName: string;
  direction: 'ltr' | 'rtl';
  bcp47: string;
}

export const SUPPORTED_LANGUAGES: LanguageConfig[] = [
  { code: 'en', name: 'English', nativeName: 'English', direction: 'ltr', bcp47: 'en-US' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', direction: 'ltr', bcp47: 'hi-IN' },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', direction: 'ltr', bcp47: 'mr-IN' },
  { code: 'es', name: 'Spanish', nativeName: 'Español', direction: 'ltr', bcp47: 'es-ES' },
  { code: 'fr', name: 'French', nativeName: 'Français', direction: 'ltr', bcp47: 'fr-FR' },
  { code: 'de', name: 'German', nativeName: 'Deutsch', direction: 'ltr', bcp47: 'de-DE' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', direction: 'ltr', bcp47: 'pt-BR' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', direction: 'ltr', bcp47: 'ja-JP' },
  { code: 'zh', name: 'Chinese', nativeName: '中文', direction: 'ltr', bcp47: 'zh-CN' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', direction: 'rtl', bcp47: 'ar-SA' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', direction: 'ltr', bcp47: 'ru-RU' },
  { code: 'ko', name: 'Korean', nativeName: '한국어', direction: 'ltr', bcp47: 'ko-KR' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano', direction: 'ltr', bcp47: 'it-IT' },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', direction: 'ltr', bcp47: 'bn-IN' },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', direction: 'rtl', bcp47: 'ur-PK' },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', direction: 'ltr', bcp47: 'ta-IN' },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', direction: 'ltr', bcp47: 'te-IN' },
];

export const DEFAULT_LANGUAGE_CODE = 'en';

export const LANGUAGE_BY_CODE = new Map<string, LanguageConfig>(
  SUPPORTED_LANGUAGES.map((l) => [l.code, l])
);

export function getLanguageConfig(code?: string): LanguageConfig {
  if (!code) return SUPPORTED_LANGUAGES[0];
  return LANGUAGE_BY_CODE.get(code.toLowerCase()) ?? SUPPORTED_LANGUAGES[0];
}
