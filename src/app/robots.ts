import type { MetadataRoute } from "next";
import { SITE_INDEXABLE, SITE_URL } from "@/lib/site-origin";

// The admin and HR panels are disallowed here too (their sign-in pages are public anyway); every
// /admin response also carries an X-Robots-Tag: noindex header from src/proxy.ts.
const PRIVATE = ["/admin", "/hr$", "/hr/", "/interview/", "/careers/resume/"];
/**
 * Bots that only fetch a page to build a link preview when someone shares it
 * (WhatsApp and Facebook use facebookexternalhit). They obey robots.txt, so
 * blocking them would leave shared links without the logo, title or text.
 * They never index anything, and every page still says noindex.
 */
const LINK_PREVIEW_BOTS = [
  "facebookexternalhit", "Facebot", "Twitterbot", "LinkedInBot", "WhatsApp",
  "Slackbot", "Slackbot-LinkExpanding", "TelegramBot", "Discordbot", "SkypeUriPreview", "Pinterestbot",
];

export default function robots(): MetadataRoute.Robots {
  // A test deployment (uat., staging., *.onrender.com, localhost …): block
  // search engines, but let link previews work when the address is shared.
  if (!SITE_INDEXABLE) {
    return {
      rules: [
        // Interview links are private: no previews for them either.
        { userAgent: LINK_PREVIEW_BOTS, allow: "/", disallow: PRIVATE },
        { userAgent: "*", disallow: "/" },
      ],
    };
  }
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // The panels and candidates' private interview links (the pages also say noindex).
      disallow: PRIVATE,
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
