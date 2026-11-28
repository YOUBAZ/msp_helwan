import { NotFoundException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Tx } from '../db/reorder';
import { events } from '../db/schema';

export type EventRow = typeof events.$inferSelect;

/**
 * Lock the event row for the rest of the transaction. Every change to seats,
 * holds or interview bookings of one event takes this lock, so they never
 * race each other.
 */
export async function lockEvent(tx: Tx, eventId: string): Promise<EventRow> {
  const [e] = await tx
    .select()
    .from(events)
    .where(eq(events.id, eventId))
    .for('update');
  if (!e) throw new NotFoundException('Event not found.');
  return e;
}
