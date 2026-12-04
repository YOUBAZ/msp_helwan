import type { JwtService } from '@nestjs/jwt';

/**
 * Short-lived pass that lets the dashboard (and a ticket holder) show the
 * cover of an event that isn't published, in a plain <img> tag (which can't
 * send a login header). Covers of published events need no pass.
 */
const HOUR = 3600;
/** Marks a token as a cover pass, so no other kind of token is accepted. */
const AUDIENCE = 'event-cover';

/**
 * Identical for the same event within an hour-long window (no issued-at
 * time, expiry rounded up), so the address doesn't change on every reload
 * and browsers can cache the picture. Valid 1 to 2 hours.
 */
export function signCoverToken(jwt: JwtService, eventId: string) {
  const now = Math.floor(Date.now() / 1000);
  const windowEnd = (Math.floor(now / HOUR) + 2) * HOUR;
  return jwt.signAsync(
    { cover: eventId },
    { noTimestamp: true, expiresIn: windowEnd - now, audience: AUDIENCE },
  );
}

export async function verifyCoverToken(
  jwt: JwtService,
  token: string | undefined,
  eventId: string,
): Promise<boolean> {
  if (!token) return false;
  try {
    const payload = await jwt.verifyAsync<{ cover?: string }>(token, {
      audience: AUDIENCE,
    });
    return payload.cover === eventId;
  } catch {
    return false;
  }
}
