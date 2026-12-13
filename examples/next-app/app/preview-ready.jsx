'use client';
import { useEffect } from 'react';

export default function PreviewReady() {
  useEffect(() => {
    window.__tenaoshiHydrated = true;
    window.dispatchEvent(new Event('tenaoshi:hydrated'));
  }, []);
  return null;
}
