import { smtpSecurity } from './smtp-security';

describe('smtpSecurity', () => {
  it('encrypts from the start on port 465', () => {
    expect(smtpSecurity('smtp.gmail.com', 465)).toEqual({
      secure: true,
      requireTLS: false,
    });
  });

  it('insists on encryption on other ports for real mail servers', () => {
    expect(smtpSecurity('smtp.gmail.com', 587)).toEqual({
      secure: false,
      requireTLS: true,
    });
    expect(smtpSecurity('SMTP-Relay.Brevo.com', 2525).requireTLS).toBe(true);
    expect(smtpSecurity('smtp.gmail.com', 587, 'true').requireTLS).toBe(true);
  });

  it('lets local test servers work without encryption', () => {
    for (const host of ['localhost', '127.0.0.1', '::1', 'mailpit', 'mail']) {
      expect(smtpSecurity(host, 1025).requireTLS).toBe(false);
    }
  });

  it('can be switched off for a server that has no encryption', () => {
    expect(smtpSecurity('mail.internal.example', 25, 'false').requireTLS).toBe(
      false,
    );
    expect(
      smtpSecurity('mail.internal.example', 25, ' FALSE ').requireTLS,
    ).toBe(false);
  });
});
