import { getLanguage } from '../i18n'

/**
 * LOQ Runtime texts. They live outside the VODKA catalogs, which upstream
 * rewrites on every release, so updating the base never conflicts with them.
 */
export function l(en: string, pt: string): string {
  return getLanguage() === 'pt-BR' ? pt : en
}
