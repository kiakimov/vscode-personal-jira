/**
 * Month grid of the calendar view.
 */
import { addDays, localDay } from '../../shared/filters';

/** Days of the grid for a month (YYYY-MM): full weeks from Monday that cover the month. */
export function calendarDays(month: string): string[] {
  const [year, monthNumber] = month.split('-').map(Number);
  const first = new Date(year, monthNumber - 1, 1);
  const offset = (first.getDay() + 6) % 7;
  const start = addDays(localDay(first), -offset);
  const last = localDay(new Date(year, monthNumber, 0));
  const result: string[] = [];
  for (let day = start; day <= last || result.length % 7 !== 0; day = addDays(day, 1)) {
    result.push(day);
  }
  return result;
}
