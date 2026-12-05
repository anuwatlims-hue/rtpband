import type { Category, SiteContent } from '../types';
import { facebookPostPluginUrl, filterByCategory } from './media';
import { renderActivities, renderPage } from './render';

export interface App {
  destroy(): void;
}

export function mount(root: HTMLElement, content: SiteContent): App {
  root.innerHTML = renderPage(content);
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof HTMLElementEventMap>(el: EventTarget, type: K | string, fn: (e: any) => void) => {
    el.addEventListener(type, fn);
    cleanups.push(() => el.removeEventListener(type, fn));
  };

  // Mobile menu
  const toggle = $<HTMLButtonElement>('.menu-toggle');
  const menu = $<HTMLElement>('#menu');
  on(toggle, 'click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    menu.classList.toggle('open', open);
  });
  on(menu, 'click', (e: MouseEvent) => {
    if ((e.target as Element).closest('a')) {
      toggle.setAttribute('aria-expanded', 'false');
      menu.classList.remove('open');
    }
  });

  // Filters
  root.querySelectorAll<HTMLElement>('.filters').forEach((group) => {
    on(group, 'click', (e: MouseEvent) => {
      const btn = (e.target as Element).closest<HTMLButtonElement>('[data-filter]');
      if (!btn) return;
      const cat = btn.dataset.filter as Category | 'all';
      group.querySelectorAll('[data-filter]').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      $('#activity-list').innerHTML = renderActivities(filterByCategory(content.activities, cat));
    });
  });

  const app: App = {
    destroy() {
      cleanups.forEach((fn) => fn());
      observer?.disconnect();
      root.innerHTML = '';
    },
  };

  // Video facades -> iframe on demand
  on($('#video-list'), 'click', (e: MouseEvent) => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-embed]');
    if (!btn) return;
    const iframe = document.createElement('iframe');
    iframe.src = btn.dataset.embed!;
    iframe.title = btn.dataset.title ?? 'วิดีโอ';
    iframe.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    iframe.className = 'frame';
    btn.replaceWith(iframe);
  });

  // Featured posts + automatic Page Plugin feed, loaded near the viewport.
  const feed = $<HTMLElement>('#fb-feed');
  const featured = root.querySelectorAll<HTMLElement>('[data-facebook-post-url]');
  const isNarrowMobile = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 700px)').matches;
  const loadFeed = () => {
    if (!isNarrowMobile) featured.forEach((container) => {
      if (container.querySelector('iframe')) return;
      const postFrame = document.createElement('iframe');
      postFrame.src = facebookPostPluginUrl(container.dataset.facebookPostUrl!, container.clientWidth || 500);
      postFrame.title = `โพสต์ Facebook: ${container.dataset.facebookPostTitle}`;
      postFrame.allow = 'encrypted-media; picture-in-picture; fullscreen';
      postFrame.allowFullscreen = true;
      container.append(postFrame);
    });
  };
  let observer: IntersectionObserver | undefined;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((en) => en.isIntersecting)) {
          loadFeed();
          observer?.disconnect();
        }
      },
      { rootMargin: '400px' },
    );
    observer.observe(featured[0] ?? feed);
  } else {
    loadFeed();
  }

  return app;
}
