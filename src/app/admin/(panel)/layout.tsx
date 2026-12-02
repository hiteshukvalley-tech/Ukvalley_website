import type { Metadata } from "next";
import { AdminShell } from "@/components/admin/admin-shell";
import { currentPanel, requireAdmin } from "@/lib/admin-session";
import { getProfile } from "@/lib/profiles-store";
import { Suspense } from "react";
import { PanelNotices } from "@/components/admin/panel-notices";

// The browser tab says which panel this is: "… | Ukvalley HR" in the HR panel (/hr), as on GrowthValley.
export async function generateMetadata(): Promise<Metadata> {
  const hr = (await currentPanel()) === "hr";
  return {
    title: { default: hr ? "HR" : "Admin", template: hr ? "%s | Ukvalley HR" : "%s | Ukvalley Admin" },
    robots: { index: false, follow: false },
  };
}

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  // Re-checks the user in the database, so a disabled account is signed out here.
  const user = await requireAdmin();
  const profile = await getProfile(user);
  const panel = await currentPanel();
  return (
    <AdminShell
      panel={panel}
      user={{ email: user.email, role: user.role, access: user.access, title: user.title, name: profile.name, photo: profile.photo }}
      notices={
        // Email health and "storage almost full" notes (streamed, so they never hold up the page), above "Go back" as on GrowthValley
        <Suspense fallback={null}>
          <PanelNotices role={user.role} access={user.access} hrPanel={panel === "hr"} />
        </Suspense>
      }
    >
      {children}
    </AdminShell>
  );
}
