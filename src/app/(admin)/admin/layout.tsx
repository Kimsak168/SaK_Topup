import { ReactNode } from "react";
import { AdminDashboardShell } from "@/components/admin/StoreAdminShell";
import "./admin-dashboard.css";
import "./admin-workspace.css";

export const metadata = {
  title: "Admin HQ — Riel Topup",
  description:
    "Official Administrator Dashboard for game catalogue synchronization, supplier routing, orders, and pricing.",
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="admin-theme min-h-screen w-full">
      <AdminDashboardShell>{children}</AdminDashboardShell>
    </div>
  );
}
