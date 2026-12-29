import { Router, useBeforeLeave, useLocation } from '@solidjs/router';
import { FileRoutes } from '@solidjs/start/router';
import { createEffect, on, Suspense } from 'solid-js';

function Layout(props) {
  if (import.meta.env.DEV) {
    const location = useLocation();
    useBeforeLeave(() => window.dispatchEvent(new Event('tenaoshi:navigate')));
    createEffect(
      on(
        () => location.pathname,
        (_, previous) => {
          window.__tenaoshiHydrated = true;
          window.dispatchEvent(new Event(previous ? 'tenaoshi:navigated' : 'tenaoshi:hydrated'));
        },
      ),
    );
  }
  return <Suspense>{props.children}</Suspense>;
}

export default function App() {
  return (
    <Router root={Layout}>
      <FileRoutes />
    </Router>
  );
}
