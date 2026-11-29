import type { ChartState } from 'layerchart';

/** The point a key moves the reader to, from `index` among `count` points; null keeps it. */
export function stepIndex(key: string, index: number | null, count: number): number | null {
  if (count === 0) return null;
  const last = count - 1;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return index === null ? last : Math.min(last, index + 1);
    case 'ArrowLeft':
    case 'ArrowUp':
      return index === null ? last : Math.max(0, index - 1);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/**
 * Shows a chart's tooltip for keyboard readers: focusing the chart shows the latest point, and
 * the arrow keys, Home, and End move between points. LayerChart's own tooltip follows only the
 * pointer.
 */
export class KeyboardTooltip {
  index = $state<number | null>(null);
  #context: () => ChartState | undefined;
  #data: () => readonly unknown[];

  constructor(context: () => ChartState | undefined, data: () => readonly unknown[]) {
    this.#context = context;
    this.#data = data;
  }

  #show(index: number) {
    this.index = index;
    const data = this.#data()[index];
    if (data !== undefined) this.#context()?.tooltip.show({ data });
  }

  focus = () => {
    const count = this.#data().length;
    if (count > 0) this.#show(this.index ?? count - 1);
  };

  blur = () => {
    this.index = null;
    this.#context()?.tooltip.hide();
  };

  keydown = (event: KeyboardEvent) => {
    const next = stepIndex(event.key, this.index, this.#data().length);
    if (next === null) return;
    event.preventDefault();
    this.#show(next);
  };
}
