import type { Attachment } from 'svelte/attachments';

/** Calls `onVisible` when the element scrolls within 400px of the viewport. */
export function whenVisible(onVisible: () => void): Attachment<HTMLElement> {
  return (node) => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onVisible();
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  };
}
