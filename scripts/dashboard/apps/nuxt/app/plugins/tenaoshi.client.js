export default defineNuxtPlugin((app) => {
  if (!import.meta.dev) return;
  app.hook('app:mounted', () => {
    window.__tenaoshiHydrated = true;
    window.dispatchEvent(new Event('tenaoshi:hydrated'));
  });
});
