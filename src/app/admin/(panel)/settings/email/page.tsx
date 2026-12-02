import { redirect } from "next/navigation";

// The Email (SMTP) page moved: the company mail server is now a service in
// Connected services (Site settings and Settings; each user's own in Settings). Old links and bookmarks land there.
export default function EmailSettingsPage() {
  redirect("/admin/settings#integration-smtp");
}
