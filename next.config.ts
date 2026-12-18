import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";
const cspHeader = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const oauthCspHeader = cspHeader.replace("form-action 'self'", "form-action 'self' https://chatgpt.com");

const attachmentCspHeader = [
  "default-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self'",
  "object-src 'self'",
  "frame-ancestors 'self'",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  images: { unoptimized: true },
  serverExternalPackages: ["better-sqlite3", "argon2"],
  experimental: {
    serverActions: { bodySizeLimit: "110mb" },
  },
  async headers() {
    return [
      {
        source: "/((?!api/attachments/).*)",
        headers: [
          { key: "Content-Security-Policy", value: cspHeader },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ],
      },
      {
        source: "/oauth/authorize",
        headers: [
          // Chromium also checks form-action on the consent POST's 303 redirect.
          { key: "Content-Security-Policy", value: oauthCspHeader },
        ],
      },
      {
        source: "/api/oauth/authorize",
        headers: [
          { key: "Content-Security-Policy", value: oauthCspHeader },
        ],
      },
      {
        source: "/api/attachments/:id",
        headers: [
          { key: "Content-Security-Policy", value: attachmentCspHeader },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
