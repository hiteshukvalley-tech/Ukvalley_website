import type { Metadata } from "next";

// An interview link that matches no interview: a real 404 for the browser, with the same friendly
// words the interview page used before (portal.tsx, "invalid").

export const metadata: Metadata = {
  title: "This link does not work",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InterviewLinkNotFound() {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold text-uk-heading">This link does not work</h1>
        <p className="mt-2 text-muted-foreground">
          This interview link is not valid or has been replaced by a newer one. Please use the link from your latest invitation email.
        </p>
      </div>
    </main>
  );
}
