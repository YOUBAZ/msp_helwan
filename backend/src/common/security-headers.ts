import type { NextFunction, Request, Response } from 'express';

/**
 * Headers for every API response. The API only ever returns JSON, images and
 * CSV, so it can be locked down hard: nothing it serves may run scripts, be
 * framed, or be guessed into another content type.
 */
export function securityHeaders(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'",
  );
  // Photos and covers are meant to be shown by the website (another origin).
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains',
    );
  }
  // Answers to signed-in requests (member lists, registrations...) must not
  // be kept by the browser or a proxy. Handlers that want caching (photo
  // routes with a viewing token) set their own header afterwards.
  if (req.headers.authorization) res.setHeader('Cache-Control', 'no-store');
  next();
}
