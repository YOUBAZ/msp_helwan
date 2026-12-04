/** Mail servers on this machine or in the local Docker network (Mailpit). */
const isLocal = (host: string) =>
  ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host) ||
  !host.includes('.');

/**
 * How the connection to the mail server is protected.
 *  - Port 465: encrypted from the first byte.
 *  - Any other port: the connection starts in plain text and must switch to
 *    encryption (STARTTLS) before the password or any email is sent. Without
 *    `requireTLS` a server (or someone in between) that doesn't offer it
 *    would get the password and every reset link in plain text.
 * Local test servers such as Mailpit don't do encryption, so they are
 * exempt; `SMTP_REQUIRE_TLS=false` exempts any other server.
 */
export function smtpSecurity(
  host: string,
  port: number,
  requireTlsSetting?: string,
): { secure: boolean; requireTLS: boolean } {
  if (port === 465) return { secure: true, requireTLS: false };
  const optedOut = requireTlsSetting?.trim().toLowerCase() === 'false';
  return {
    secure: false,
    requireTLS: !optedOut && !isLocal(host.trim().toLowerCase()),
  };
}
