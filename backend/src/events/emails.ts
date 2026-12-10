import { esc, layout } from '../mail/templates';
import type { Mail } from '../mail/mail.service';
import { formatCairo } from './timeline';

type Ev = {
  title: string;
  startsAt: Date;
  venue: string;
  venueMapUrl?: string | null;
};
type VenueInfo = { venue: string; venueMapUrl?: string | null };
type Person = { email: string; name: string };

const when = (e: Ev) => `${formatCairo(e.startsAt)} (Cairo time)`;
const venueHtml = (e: VenueInfo) =>
  `<b>Where:</b> <span dir="auto">${esc(e.venue)}</span>` +
  (e.venueMapUrl
    ? `<br><a href="${esc(e.venueMapUrl)}" style="color:#1e3a8a;font-weight:600">Open location on Google Maps</a>`
    : '');
const venueText = (e: VenueInfo) =>
  `Where: ${e.venue}${e.venueMapUrl ? `\nGoogle Maps: ${e.venueMapUrl}` : ''}`;
const details = (e: Ev) => [`<b>When:</b> ${esc(when(e))}`, venueHtml(e)];
const first = (name: string) => esc(name.split(' ')[0]);
type Cancelled = { committee: string; startsAt: string };
const cancelledLines = (list: Cancelled[] = []) =>
  list.map(
    (i) => `${i.committee}: ${formatCairo(new Date(i.startsAt))} (Cairo time)`,
  );
const cancelledHtml = (list?: Cancelled[]) =>
  list?.length
    ? [
        '<b>Your interviews were cancelled too:</b><br>' +
          cancelledLines(list).map(esc).join('<br>'),
      ]
    : [];
const cancelledText = (list?: Cancelled[]) =>
  list?.length
    ? `\n\nYour interviews were cancelled too:\n${cancelledLines(list).join('\n')}`
    : '';

/** Ticket with the QR code attached (confirmed, or promoted from the waiting list). */
type Interview = { committee: string; startsAt: string };
const interviewLine = (i: Interview) =>
  `${i.committee}, ${formatCairo(new Date(i.startsAt))} (Cairo time)`;

/**
 * Recruitment events: the time a candidate needs is their own interview,
 * never the event's start. Emails about such an event get this instead of
 * the "When" line.
 */
export type RecruitmentInfo = {
  /** The candidate's booked interviews (none yet: they get the booking link). */
  interviews?: Interview[];
  bookingLink: string;
  /** On the waiting list: interviews are picked once they get a seat. */
  waitlisted?: boolean;
};
const NO_SEAT_YET = "you'll pick a time once you get a seat.";
const interviewHtml = (r: RecruitmentInfo) => {
  const list = r.interviews ?? [];
  if (list.length) {
    return `<b>Your interview${list.length > 1 ? 's' : ''}:</b> ${list
      .map((i) => esc(interviewLine(i)))
      .join('<br>')}`;
  }
  return r.waitlisted
    ? `<b>Your interview:</b> ${NO_SEAT_YET}`
    : `<b>Your interview:</b> not booked yet. <a href="${esc(r.bookingLink)}">Book your interview</a>`;
};
const interviewText = (r: RecruitmentInfo) => {
  const list = r.interviews ?? [];
  if (list.length) {
    return `Your interview${list.length > 1 ? 's' : ''}: ${list.map(interviewLine).join('; ')}`;
  }
  return r.waitlisted
    ? `Your interview: ${NO_SEAT_YET}`
    : `Your interview: not booked yet. Book it here: ${r.bookingLink}`;
};

export function ticketEmail(
  p: Person,
  e: Ev,
  link: string,
  qr: Buffer,
  promoted = false,
  extra: { interviews?: Interview[]; bookingLink?: string } = {},
): Mail {
  const intro = promoted
    ? `Good news, ${first(p.name)}! A seat opened up and it's yours.`
    : `You're registered, ${first(p.name)}! See you there.`;
  // Recruitment: the time that matters is the interview, not the event start.
  const recruitment = !!extra.bookingLink;
  const interview = extra.interviews?.[0];
  const book = extra.bookingLink ?? '';
  const whenHtml = !recruitment
    ? details(e)
    : [
        interview
          ? `<b>Your interview:</b> ${esc(interviewLine(interview))}`
          : `<b>Your interview:</b> not booked yet. <a href="${esc(book)}">Book your interview</a>`,
        `<b>Where:</b> <span dir="auto">${esc(e.venue)}</span>` +
          (e.venueMapUrl
            ? `<br><a href="${esc(e.venueMapUrl)}" style="color:#1e3a8a;font-weight:600">Open location on Google Maps</a>`
            : ''),
        ...(interview
          ? [
              `Please arrive 10 minutes early. <a href="${esc(book)}">Change or cancel your interview</a>`,
            ]
          : []),
      ];
  const whenText = !recruitment
    ? `When: ${when(e)}\n${venueText(e)}`
    : interview
      ? `Your interview: ${interviewLine(interview)}\n${venueText(e)}\nChange or cancel your interview: ${book}`
      : `Your interview: not booked yet. Book it here: ${book}\n${venueText(e)}`;
  return {
    to: p.email,
    subject: `Your ticket: ${e.title}`,
    html: layout({
      heading: e.title,
      paragraphs: [
        intro,
        ...whenHtml,
        'Show this QR code at the door:',
        '<img src="cid:ticket-qr" alt="Ticket QR code" width="220" height="220" style="display:block;border:8px solid #fff;border-radius:12px">',
      ],
      button: { label: 'Open my ticket', url: link },
      footnote:
        "Can't make it? Open your ticket and cancel, so someone on the waiting list gets your seat.",
    }),
    text: `${intro.replace(/<[^>]+>/g, '')}\n\n${e.title}\n${whenText}\n\nYour ticket (show it at the door, or cancel): ${link}`,
    attachments: [{ filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' }],
  };
}

export function waitlistedEmail(
  p: Person,
  e: Ev,
  link: string,
  position: number,
  recruitment?: RecruitmentInfo,
): Mail {
  return {
    to: p.email,
    subject: `You're on the waiting list: ${e.title}`,
    html: layout({
      heading: e.title,
      paragraphs: [
        `Thanks, ${first(p.name)}. The event is full, so you're <b>number ${position}</b> on the waiting list.`,
        "If a seat opens up, you'll get it automatically and we'll email your ticket.",
        ...(recruitment
          ? [interviewHtml({ ...recruitment, waitlisted: true }), venueHtml(e)]
          : details(e)),
      ],
      button: { label: 'View my place', url: link },
    }),
    text: `The event is full: you're number ${position} on the waiting list for ${e.title}.\nIf a seat opens up you'll get it automatically and we'll email your ticket.\n\n${link}`,
  };
}

export function eventChangedEmail(
  p: Person,
  e: Ev,
  link: string,
  recruitment?: RecruitmentInfo,
): Mail {
  return {
    to: p.email,
    subject: `Event details changed: ${e.title}`,
    html: layout({
      heading: 'The event details have changed',
      paragraphs: [
        `Hi ${first(p.name)}, please note the updated details for <b>${esc(e.title)}</b>:`,
        ...(recruitment
          ? [interviewHtml(recruitment), venueHtml(e)]
          : details(e)),
      ],
      button: { label: 'Open my ticket', url: link },
    }),
    text: `Updated details for ${e.title}:\n${
      recruitment ? interviewText(recruitment) : `When: ${when(e)}`
    }\n${venueText(e)}\n\n${link}`,
  };
}

export function eventCancelledEmail(
  p: Person,
  e: Ev,
  interviews?: Cancelled[],
  /** Recruitment: the event's own start time means nothing to a candidate. */
  recruitment = false,
): Mail {
  const which = recruitment ? '' : ` (${when(e)})`;
  return {
    to: p.email,
    subject: `Event cancelled: ${e.title}`,
    html: layout({
      heading: 'This event has been cancelled',
      paragraphs: [
        `Hi ${first(p.name)}, we're sorry: <b>${esc(e.title)}</b>${esc(which)} has been cancelled.`,
        ...cancelledHtml(interviews),
        'Follow MSP Tech Club for upcoming events.',
      ],
    }),
    text: `Sorry, ${e.title}${which} has been cancelled.${cancelledText(interviews)}`,
  };
}

export function registrationCancelledEmail(
  p: Person,
  e: Ev,
  interviews?: Cancelled[],
): Mail {
  return {
    to: p.email,
    subject: `Registration cancelled: ${e.title}`,
    html: layout({
      heading: 'Your registration was cancelled',
      paragraphs: [
        `Hi ${first(p.name)}, your registration for <b>${esc(e.title)}</b> was cancelled by the organisers.`,
        ...cancelledHtml(interviews),
        'If you think this is a mistake, reply to this email.',
      ],
    }),
    text: `Your registration for ${e.title} was cancelled by the organisers. Reply to this email if you think this is a mistake.${cancelledText(interviews)}`,
  };
}

export function reminderEmail(
  p: Person,
  e: Ev,
  link: string,
  qr: Buffer,
): Mail {
  return {
    to: p.email,
    subject: `Tomorrow: ${e.title}`,
    html: layout({
      heading: `See you tomorrow, ${first(p.name)}!`,
      paragraphs: [
        `A reminder that <b>${esc(e.title)}</b> is tomorrow.`,
        ...details(e),
        'Show this QR code at the door:',
        '<img src="cid:ticket-qr" alt="Ticket QR code" width="220" height="220" style="display:block;border:8px solid #fff;border-radius:12px">',
      ],
      button: { label: 'Open my ticket', url: link },
      footnote:
        "Can't make it after all? Please cancel from your ticket so someone else gets your seat.",
    }),
    text: `Reminder: ${e.title} is tomorrow.\nWhen: ${when(e)}\n${venueText(e)}\n\nYour ticket: ${link}`,
    attachments: [{ filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' }],
  };
}

// ---------- Interviews ----------

type InterviewItem = { committee: string; startsAt: Date };
const at = (d: Date) => `${formatCairo(d)} (Cairo time)`;

export function interviewBookedEmail(
  p: Person,
  e: { title: string },
  i: InterviewItem,
  link: string,
): Mail {
  return {
    to: p.email,
    subject: `Interview booked: ${i.committee}`,
    html: layout({
      heading: 'Your interview is booked',
      paragraphs: [
        `Hi ${first(p.name)}, your <b>${esc(i.committee)}</b> interview for <b>${esc(e.title)}</b> is booked.`,
        `<b>When:</b> ${esc(at(i.startsAt))}`,
        'Bring your ticket QR code on the day.',
      ],
      button: { label: 'See my interviews', url: link },
    }),
    text: `Your ${i.committee} interview for ${e.title} is booked: ${at(i.startsAt)}.\n\n${link}`,
  };
}

export function interviewMovedEmail(
  p: Person,
  e: { title: string },
  committee: string,
  from: Date,
  to: Date,
  link: string,
  byClub = false,
): Mail {
  const who = byClub ? 'The club moved' : 'You moved';
  return {
    to: p.email,
    subject: `Interview moved: ${committee}`,
    html: layout({
      heading: 'Your interview time changed',
      paragraphs: [
        `Hi ${first(p.name)}, ${who.toLowerCase()} your <b>${esc(committee)}</b> interview for <b>${esc(e.title)}</b>.`,
        `<b>Before:</b> ${esc(at(from))}`,
        `<b>Now:</b> ${esc(at(to))}`,
      ],
      button: { label: 'See my interviews', url: link },
    }),
    text: `${who} your ${committee} interview for ${e.title}.\nBefore: ${at(from)}\nNow: ${at(to)}\n\n${link}`,
  };
}

export function interviewCancelledEmail(
  p: Person,
  e: { title: string },
  i: InterviewItem,
  byClub: boolean,
  link: string,
): Mail {
  const line = byClub
    ? `the club cancelled your <b>${esc(i.committee)}</b> interview`
    : `your <b>${esc(i.committee)}</b> interview is cancelled`;
  return {
    to: p.email,
    subject: `Interview cancelled: ${i.committee}`,
    html: layout({
      heading: 'Interview cancelled',
      paragraphs: [
        `Hi ${first(p.name)}, ${line} for <b>${esc(e.title)}</b> (${esc(at(i.startsAt))}).`,
        'You can book another time from your interviews page.',
      ],
      button: { label: 'Book another time', url: link },
    }),
    text: `${line.replace(/<[^>]+>/g, '')} for ${e.title} (${at(i.startsAt)}).\n\nBook another time: ${link}`,
  };
}

/** The candidate cancelled their own registration (Recruitment events). */
export function selfCancelledEmail(
  p: Person,
  e: Ev,
  interviews: Cancelled[],
): Mail {
  return {
    to: p.email,
    subject: `Registration cancelled: ${e.title}`,
    html: layout({
      heading: 'Your registration is cancelled',
      paragraphs: [
        `Hi ${first(p.name)}, your registration for <b>${esc(e.title)}</b> is cancelled, as you asked.`,
        ...cancelledHtml(interviews),
      ],
    }),
    text: `Your registration for ${e.title} is cancelled, as you asked.${cancelledText(interviews)}`,
  };
}

export function interviewReminderEmail(
  p: Person,
  e: { title: string; venue: string; venueMapUrl?: string | null },
  items: Cancelled[],
  link: string,
  qr?: Buffer,
): Mail {
  const lines = cancelledLines(items);
  return {
    to: p.email,
    subject: `Interview tomorrow: ${e.title}`,
    html: layout({
      heading: `Good luck tomorrow, ${first(p.name)}!`,
      paragraphs: [
        `A reminder of your interview${items.length > 1 ? 's' : ''} for <b>${esc(e.title)}</b>:`,
        lines.map(esc).join('<br>'),
        venueHtml(e),
        ...(qr
          ? [
              'Show this QR code at the door:',
              '<img src="cid:ticket-qr" alt="Ticket QR code" width="220" height="220" style="display:block;border:8px solid #fff;border-radius:12px">',
            ]
          : ['Bring your ticket QR code.']),
      ],
      button: { label: 'See my interviews', url: link },
    }),
    text: `Your interviews for ${e.title} tomorrow:\n${lines.join('\n')}\n${venueText(e)}\n\n${link}`,
    ...(qr
      ? {
          attachments: [
            { filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' },
          ],
        }
      : {}),
  };
}

export function notBookedEmail(
  p: Person,
  e: { title: string },
  link: string,
): Mail {
  return {
    to: p.email,
    subject: `Book your interview: ${e.title}`,
    html: layout({
      heading: "You haven't booked your interview yet",
      paragraphs: [
        `Hi ${first(p.name)}, you're registered for <b>${esc(e.title)}</b> but haven't picked an interview time yet.`,
        'Interviews start in two days. Pick a time while there are free places.',
      ],
      button: { label: 'Book my interview', url: link },
    }),
    text: `You're registered for ${e.title} but haven't booked an interview yet. Interviews start in two days.\n\nBook now: ${link}`,
  };
}

/** Sends full interview details (exact time, entrance QR code, and location). */
export function interviewDetailsEmail(
  p: Person,
  e: { title: string; venue: string; venueMapUrl?: string | null },
  interviews: InterviewItem[],
  link: string,
  bookingLink: string,
  qr: Buffer,
): Mail {
  const lines = interviews.map((i) => `${i.committee}: ${at(i.startsAt)}`);
  const hasInterviews = lines.length > 0;
  return {
    to: p.email,
    subject: `Your interview details: ${e.title}`,
    html: layout({
      heading: `Your interview details, ${first(p.name)}`,
      paragraphs: [
        hasInterviews
          ? `Here are your confirmed details for <b>${esc(e.title)}</b>. Please arrive 10 minutes early.`
          : `You're registered for <b>${esc(e.title)}</b>, but you haven't picked an interview time yet.`,
        hasInterviews
          ? `<b>Your interview${lines.length > 1 ? 's' : ''}:</b><br>${lines.map(esc).join('<br>')}`
          : `<b>Your interview:</b> not booked yet. <a href="${esc(bookingLink)}">Book your interview</a>`,
        venueHtml(e),
        'Show this QR code at the entrance:',
        '<img src="cid:ticket-qr" alt="Entrance QR code" width="220" height="220" style="display:block;border:8px solid #fff;border-radius:12px">',
      ],
      button: { label: 'Open my ticket', url: link },
      footnote: hasInterviews
        ? `Need to reschedule? <a href="${esc(bookingLink)}" style="color:#1e3a8a">Change or cancel your interview</a>.`
        : undefined,
    }),
    text:
      (hasInterviews
        ? `Your interview${lines.length > 1 ? 's' : ''} for ${e.title}:\n${lines.join('\n')}`
        : `You haven't booked your interview for ${e.title} yet. Book here: ${bookingLink}`) +
      `\n${venueText(e)}\n\nYour entrance ticket (show at the door): ${link}`,
    attachments: [{ filename: 'ticket-qr.png', content: qr, cid: 'ticket-qr' }],
  };
}

/** Re-sends the correct interview details (e.g. after a wrong email). */
export function interviewCorrectionEmail(
  p: Person,
  e: { title: string; venue: string },
  interview: { committee: string; startsAt: Date } | null,
  link: string,
): Mail {
  const line = interview
    ? `${interview.committee}, ${at(interview.startsAt)}`
    : null;
  return {
    to: p.email,
    subject: `Correction: your interview time — ${e.title}`,
    html: layout({
      heading: 'Your correct interview details',
      paragraphs: [
        `Hi ${first(p.name)}, our previous email showed the event's start time by mistake. Sorry for the confusion.`,
        line
          ? `<b>Your interview:</b> ${esc(line)}`
          : "<b>Your interview:</b> you haven't booked one yet.",
        `<b>Where:</b> ${esc(e.venue)}`,
      ],
      button: line
        ? { label: 'Change or cancel your interview', url: link }
        : { label: 'Book my interview', url: link },
    }),
    text: line
      ? `Our previous email showed the event's start time by mistake. Sorry for the confusion.\n\nYour interview: ${line}\nWhere: ${e.venue}\n\nChange or cancel your interview: ${link}`
      : `Our previous email showed the event's start time by mistake. Sorry for the confusion.\n\nYou haven't booked your interview yet. Book it here: ${link}\nWhere: ${e.venue}`,
  };
}
