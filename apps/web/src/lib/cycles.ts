import { type CycleState, formatDueDate } from '@tail/domain';

type Dated = { state: CycleState; startDate: string; endDate: string; daysLeft: number };

/** A cycle's dates, like `Dec 7, 2026 to Dec 20, 2026`. */
export function cycleDates(cycle: Pick<Dated, 'startDate' | 'endDate'>): string {
  return `${formatDueDate(cycle.startDate)} to ${formatDueDate(cycle.endDate)}`;
}

/** Where a cycle stands: days left in the current one, or when another starts or ended. */
export function cycleWhen(cycle: Dated): string {
  switch (cycle.state) {
    case 'current':
      return `${cycle.daysLeft} ${cycle.daysLeft === 1 ? 'day' : 'days'} left`;
    case 'upcoming':
      return `Starts ${formatDueDate(cycle.startDate)}`;
    case 'past':
      return `Ended ${formatDueDate(cycle.endDate)}`;
    default: {
      const _exhaustive: never = cycle.state;
      return _exhaustive;
    }
  }
}
