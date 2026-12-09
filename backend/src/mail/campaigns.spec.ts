import { interviewDetailsEmail } from '../events/emails';
import { renderCustomCampaignEmail } from './campaigns.service';

describe('interviewDetailsEmail', () => {
  it('includes all interview times, entrance QR code, and Arabic location with Google Maps link', () => {
    const qr = Buffer.from('fake-png');
    const mail = interviewDetailsEmail(
      { name: 'Ahmed Mohamed', email: 'ahmed@example.com' },
      {
        title: 'Recruitment 2026',
        venue:
          'عمارة 47 شقة 21 في قلب ميدان الدقي فوق بن عبد المعبود امام مترو الدقي',
        venueMapUrl: 'https://maps.google.com/?cid=382923541431975791&entry=gps',
      },
      [
        { committee: 'Web Development', startsAt: new Date('2026-12-15T12:00:00Z') },
        { committee: 'AI', startsAt: new Date('2026-12-15T13:30:00Z') },
      ],
      'https://msp.example.com/tickets/abc',
      'https://msp.example.com/tickets/abc/interviews',
      qr,
    );

    expect(mail.to).toBe('ahmed@example.com');
    expect(mail.subject).toBe('Your interview details: Recruitment 2026');
    expect(mail.html).toContain('Web Development:');
    expect(mail.html).toContain('AI:');
    expect(mail.html).toContain('cid:ticket-qr');
    expect(mail.html).toContain('عمارة 47 شقة 21');
    expect(mail.html).toContain(
      'https://maps.google.com/?cid=382923541431975791&#38;entry=gps',
    );
    expect(mail.text).toContain(
      'https://maps.google.com/?cid=382923541431975791&entry=gps',
    );
    expect(mail.attachments).toEqual([
      { filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' },
    ]);
  });

  it('shows booking link when no interview is booked yet', () => {
    const mail = interviewDetailsEmail(
      { name: 'Sara Ali', email: 'sara@example.com' },
      { title: 'Recruitment 2026', venue: 'Dokki' },
      [],
      'https://msp.example.com/tickets/xyz',
      'https://msp.example.com/tickets/xyz/interviews',
      Buffer.from('qr'),
    );

    expect(mail.html).toContain('not booked yet');
    expect(mail.html).toContain('https://msp.example.com/tickets/xyz/interviews');
    expect(mail.attachments).toHaveLength(1);
  });
});

describe('renderCustomCampaignEmail', () => {
  it('interpolates variables, escapes HTML, and attaches QR when provided', () => {
    const qr = Buffer.from('qr-bytes');
    const mail = renderCustomCampaignEmail(
      {
        to: 'user@example.com',
        subject: 'Update for {{firstName}}',
        heading: 'Hi {{name}}',
        body: 'Welcome to {{eventTitle}}.\n\nVenue: {{venue}}',
        buttonLabel: 'Open Ticket',
        buttonUrl: '{{ticketLink}}',
      },
      {
        firstName: 'Omar',
        name: 'Omar <script>',
        eventTitle: 'Recruitment',
        venue: 'Dokki',
        ticketLink: 'https://msp.example.com/tickets/123',
      },
      qr,
    );

    expect(mail.subject).toBe('Update for Omar');
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&#60;script&#62;');
    expect(mail.html).toContain('cid:ticket-qr');
    expect(mail.html).toContain('https://msp.example.com/tickets/123');
    expect(mail.attachments).toHaveLength(1);
  });
});
