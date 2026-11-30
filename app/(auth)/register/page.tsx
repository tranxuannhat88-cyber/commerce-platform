"use client";

import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";

function RegisterRedirectContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    const next = searchParams.get("next");
    const target =
      next && next.startsWith("/") && !next.startsWith("//")
        ? `/login?mode=register&next=${encodeURIComponent(next)}`
        : "/login?mode=register";
    router.replace(target);
  }, [router, searchParams]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-6 text-center">
      <div className="animate-pulse text-xs text-neutral-500 font-bold">
        Đang chuyển tiếp tới trang đăng ký tài khoản...
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-neutral-950 p-6 text-center text-xs text-neutral-500">
          Đang chuyển tiếp...
        </div>
      }
    >
      <RegisterRedirectContent />
    </Suspense>
  );
}
