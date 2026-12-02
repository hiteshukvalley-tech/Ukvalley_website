import type { Metadata } from "next";

// A Round 2 booking link that matches no booking: a real 404 for the browser, in plain words.

export const metadata: Metadata = {
  title: "This booking link does not work",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function BookingLinkNotFound() {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold text-uk-heading">This booking link does not work</h1>
        <p className="mt-2 text-muted-foreground">
          The link is not complete or is no longer valid. Please open the link from your latest invitation email, or reply to that email and we will send you a new one.
        </p>
      </div>
    </main>
  );
}
