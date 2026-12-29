'use client';
import { useEffect } from 'react';

export default function PreviewReady() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    window.__tenaoshiHydrated = true;
    window.dispatchEvent(new Event('tenaoshi:hydrated'));
  }, []);
  return null;
}
