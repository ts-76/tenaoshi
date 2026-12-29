<script>
  import { dev } from '$app/environment';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  let { children } = $props();

  if (dev) {
    beforeNavigate(() => window.dispatchEvent(new Event('tenaoshi:navigate')));
    afterNavigate(({ from }) => {
      window.__tenaoshiHydrated = true;
      window.dispatchEvent(new Event(from ? 'tenaoshi:navigated' : 'tenaoshi:hydrated'));
    });
  }
</script>

<nav><a href="/details">Details</a></nav>
<section id="shared"><h2>Same label</h2></section>
{@render children()}
