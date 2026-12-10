import {
  eventCancelledEmail,
  eventChangedEmail,
  waitlistedEmail,
} from './emails';
import { formatCairo } from './timeline';

/**
 * Recruitment emails tell a candidate their own interview time. The event's
 * start time means nothing to them and must not appear.
 */
describe('recruitment emails', () => {
  const p = { email: 'cand@example.com', name: 'Mona Adel' };
  const e = {
    title: 'Recruitment 2026',
    startsAt: new Date('2026-12-20T07:00:00Z'), // 9:00 am in Cairo
    venue: 'Hall A',
  };
  const eventStart = formatCairo(e.startsAt);
  const interview = {
    committee: 'Back End',
    startsAt: '2026-12-21T12:40:00.000Z', // 2:40 pm in Cairo, next day
  };
  const interviewTime = formatCairo(new Date(interview.startsAt));
  const bookingLink = 'https://msp.example.com/tickets/abc/interviews';
  const link = 'https://msp.example.com/tickets/abc';
  const both = (m: { html: string; text: string }) => `${m.html}\n${m.text}`;

  it('is checking two different times', () => {
    expect(interviewTime).not.toBe(eventStart);
    expect(eventStart).toMatch(/09:00 am/);
    expect(interviewTime).toMatch(/02:40 pm/);
  });

  describe('details changed', () => {
    it('shows the booked interview, not the event start', () => {
      const m = eventChangedEmail(p, e, link, {
        interviews: [interview],
        bookingLink,
      });
      expect(m.html).toContain(`Back End, ${interviewTime} (Cairo time)`);
      expect(m.text).toContain(`Back End, ${interviewTime} (Cairo time)`);
      expect(both(m)).not.toContain(eventStart);
      expect(both(m)).not.toContain('When:');
      expect(m.html).toContain('Hall A');
    });

    it('gives the booking link to someone who has not booked', () => {
      const m = eventChangedEmail(p, e, link, { bookingLink });
      expect(m.html).toContain('not booked yet');
      expect(both(m)).toContain(bookingLink);
      expect(both(m)).not.toContain(eventStart);
    });

    it('tells someone on the waiting list they pick a time later', () => {
      const m = eventChangedEmail(p, e, link, {
        bookingLink,
        waitlisted: true,
      });
      expect(both(m)).toContain('once you get a seat');
      expect(both(m)).not.toContain(bookingLink);
      expect(both(m)).not.toContain(eventStart);
    });

    it('still shows the event start for other events', () => {
      const m = eventChangedEmail(p, e, link);
      expect(m.html).toContain(eventStart);
      expect(m.text).toContain(`When: ${eventStart}`);
    });
  });

  describe('waiting list', () => {
    it('does not show the event start', () => {
      const m = waitlistedEmail(p, e, link, 3, { bookingLink });
      expect(m.html).toContain('number 3');
      expect(m.html).toContain('once you get a seat');
      expect(m.html).toContain('Hall A');
      expect(both(m)).not.toContain(eventStart);
      expect(both(m)).not.toContain('When:');
    });

    it('still shows the event start for other events', () => {
      expect(waitlistedEmail(p, e, link, 3).html).toContain(eventStart);
    });
  });

  describe('event cancelled', () => {
    const cancelled = [interview];

    it('lists the cancelled interview, not the event start', () => {
      const m = eventCancelledEmail(p, e, cancelled, true);
      expect(both(m)).toContain(`Back End: ${interviewTime} (Cairo time)`);
      expect(both(m)).not.toContain(eventStart);
      expect(m.html).toContain('<b>Recruitment 2026</b> has been cancelled.');
    });

    it('still shows the event start for other events', () => {
      const m = eventCancelledEmail(p, e);
      expect(m.html).toContain(eventStart);
      expect(m.text).toContain(eventStart);
    });
  });
});
