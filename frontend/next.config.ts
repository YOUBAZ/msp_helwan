import type { NextConfig } from "next";

const dev = process.env.NODE_ENV !== "production";
/** Where the browser calls the API and loads photos from. */
const apiOrigin = new URL(process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4001/api").origin;

/**
 * What pages may load and talk to. The login token is kept in the browser,
 * so this is what limits the damage if a script were ever injected: it can't
 * pull in code from elsewhere or send data to another server.
 * ('unsafe-inline' is needed for the scripts Next.js writes into each page.)
 */
const csp = [
  "default-src 'self'",
  // Cloudflare: the optional "are you human?" check on public forms.
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  // data: ticket QR codes, blob: photo previews before upload, ytimg: video thumbnails.
  `img-src 'self' data: blob: ${apiOrigin} https://i.ytimg.com`,
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin}${dev ? " ws: wss:" : ""}`,
  // Embedded videos on the Media page, and the human check.
  "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://www.facebook.com https://drive.google.com https://challenges.cloudflare.com",
  // The QR scanner at check-in decodes in a worker.
  "worker-src 'self' blob:",
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Ticket and set-password links carry a secret in the address: never send
  // the full address to other sites.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // The camera is only for scanning tickets at check-in.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
  ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
