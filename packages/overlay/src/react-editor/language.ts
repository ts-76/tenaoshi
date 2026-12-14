import { useSyncExternalStore } from 'react';
import { japanese } from './messages.js';

export type Language = 'en' | 'ja';
const key = 'tenaoshi.language';
export function resolveLanguage(saved: string | null, preferred: string): Language {
  if (saved === 'ja' || saved === 'en') return saved;
  return /^ja(?:-|$)/i.test(preferred) ? 'ja' : 'en';
}
function initialLanguage() {
  if (typeof document === 'undefined') return 'en';
  let saved = null;
  try {
    saved = localStorage.getItem(key);
  } catch {}
  return resolveLanguage(saved, navigator.language);
}
let current = initialLanguage();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function setLanguage(next: Language) {
  current = next;
  document.documentElement.lang = next;
  try {
    localStorage.setItem(key, next);
  } catch {}
  listeners.forEach((listener) => listener());
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, () => current);
}
export function message(language: Language, english: string, ...values: (string | number)[]) {
  const template =
    language === 'ja' && Object.hasOwn(japanese, english) ? japanese[english] : english;
  return template.replace(/\{(\d+)\}/g, (match, index) => String(values[index] ?? match));
}
export function translate(english: string, ...values: (string | number)[]) {
  return message(current, english, ...values);
}
export function useMessages() {
  const language = useLanguage();
  return (english: string, ...values: (string | number)[]) => message(language, english, ...values);
}
export function notice(text: string) {
  if (current !== 'ja') return text;
  if (
    /^(STALE_DIGEST:|HISTORY_CONFLICT:|RECOVERY_CONFLICT:|(?:Undo|Redo) stopped|Save not confirmed\.)/.test(
      text,
    )
  )
    return (
      '保存や履歴の操作を完了できませんでした。外部の変更を残すには、対象ファイルを確認し、必要な変更だけを手動で反映してください。 ' +
      text
    );
  return translate(text);
}

// Keep the original diagnostic (including paths and error codes) when it
// isn't a known UI message.
export function detailError(error: string) {
  if (current === 'en') return error;
  const key = error.replace(/^Error: /, '');
  if (Object.hasOwn(japanese, key)) return translate(key);
  const localized = notice(error);
  return localized === error
    ? translate('Check the selection and source, then try again. {0}', error)
    : localized;
}
