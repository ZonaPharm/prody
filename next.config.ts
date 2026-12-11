import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ['nodemailer', '@napi-rs/canvas', 'imapflow', 'mailparser'],
  // The PDF the assistant makes reads its Cyrillic font from disk.
  outputFileTracingIncludes: {
    '/api/assistant/**': ['./src/lib/assistant/fonts/*.ttf'],
  },
};

export default nextConfig;
