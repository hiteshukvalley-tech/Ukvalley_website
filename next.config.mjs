// Plain JavaScript (not TypeScript): a host without Next's native compiler
// can load this file as-is, without compiling it first.

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Lets a test/CI build run beside `next dev` without sharing its .next folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Pin Turbopack's workspace root to this app so the build stops warning about
  // the parent folder's package-lock.json living outside a Git repository.
  turbopack: {
    root: process.cwd(),
  },
  // Dev only: let phones/tablets on the local network open the dev server
  // (e.g. http://192.168.1.11:3000). Without this, Next 16 answers the
  // page's JS chunks with 403, so nothing hydrates — the loader never
  // fades and the menu, popup and animations stay dead on mobile.
  // Private LAN ranges only; this has no effect on production builds.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.*.*.*"],
  // Large server-only libraries loaded from node_modules at run time instead of being compiled
  // into every route that reaches them (QA N1: slow dev compiles of /careers, /interview/…).
  // mongodb and @aws-sdk/client-s3 are already on Next's built-in list.
  serverExternalPackages: ["exceljs", "imapflow", "nodemailer", "mammoth"],
  // Brand files (logo, share image) in public/brand: let browsers keep them a
  // day and refresh in the background, instead of re-checking on every visit
  // (public files are served with max-age=0 by default). Build output under
  // /_next/static is already cached for a year by Next itself.
  async headers() {
    return [
      {
        source: "/brand/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
    ];
  },
  // Renamed product pages: keep old links and search results working.
  async redirects() {
    return [
      { source: "/products/cube-capital", destination: "/products/cubez-capital", permanent: true },
    ];
  },
  images: {
    // Next 16 only allows quality 75 by default. 95 is used for the
    // circular page-hero artwork, where fine detail must stay crisp; 55 for
    // the dark photo heroes (hero-photo.tsx), which sit under a ~90% overlay.
    qualities: [55, 75, 95],
    // AVIF first (Safari 16+, Chrome, Firefox, Edge), WebP for the rest. The
    // hero photos come out ~45% smaller than WebP. AVIF is slower to encode,
    // but only on an image's first request; the result is cached after that.
    formats: ["image/avif", "image/webp"],
  },
};

export default nextConfig;
