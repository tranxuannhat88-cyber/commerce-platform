import { DashboardSidebar } from "@/components/dashboard/sidebar";
import { DashboardHeader } from "@/components/dashboard/header";
import { MobileBottomNav } from "@/components/pwa/mobile-bottom-nav";
import { DashboardCartShell } from "@/components/dashboard/dashboard-cart-shell";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <DashboardCartShell>
      <div className="flex min-h-screen bg-neutral-50 dark:bg-neutral-950 font-sans text-neutral-900 dark:text-neutral-100">
        {/* Desktop Sidebar */}
        <div className="print:hidden flex shrink-0">
          <DashboardSidebar />
        </div>

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="print:hidden">
            <DashboardHeader />
          </div>
          <main className="flex-1 p-4 sm:p-6 md:p-8 max-w-[1680px] w-full mx-auto pb-28 md:pb-8 print:p-0 print:pb-0">
            {children}
          </main>
        </div>

        {/* Mobile Bottom Navigation Bar */}
        <div className="print:hidden">
          <MobileBottomNav />
        </div>
      </div>
    </DashboardCartShell>
  );
}

