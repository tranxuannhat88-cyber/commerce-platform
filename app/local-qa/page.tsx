"use client";

import { useState } from "react";

export default function LocalQaPage() {
  const [bootstrapSecret, setBootstrapSecret] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function startSellerSession(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setStatus("");
    try {
      const response = await fetch("/api/local/session", {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "x-local-seller-bootstrap": bootstrapSecret }, body: JSON.stringify({ role: "seller" }),
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "SELLER_BOOTSTRAP_FAILED");
      setStatus("Phiên seller local đã mở trong trình duyệt này.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Không mở được phiên local.");
    } finally {
      setBootstrapSecret(""); setBusy(false);
    }
  }

  async function startGuestSession() {
    setBusy(true); setStatus("");
    try {
      const response = await fetch("/api/local/session", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "guest" }) });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.error || "GUEST_SESSION_FAILED");
      setStatus("Phiên guest local đã mở trong trình duyệt này.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Không mở được phiên local.");
    } finally { setBusy(false); }
  }

  return <main className="mx-auto max-w-lg p-8 space-y-6">
    <header><h1 className="text-2xl font-bold">Hinex local QA session</h1><p className="mt-2 text-sm text-neutral-600">Dành cho môi trường local loopback. Secret chỉ gửi tới API local để cấp cookie HttpOnly, không được lưu vào trình duyệt.</p></header>
    <button type="button" disabled={busy} onClick={startGuestSession} className="rounded-lg bg-blue-700 px-4 py-2 text-white">Mở phiên guest</button>
    <form onSubmit={startSellerSession} className="space-y-3 rounded-xl border p-4">
      <label htmlFor="seller-bootstrap" className="block text-sm font-semibold">Seller bootstrap secret local</label>
      <input id="seller-bootstrap" type="password" autoComplete="off" value={bootstrapSecret} onChange={(event) => setBootstrapSecret(event.target.value)} className="w-full rounded-lg border px-3 py-2" />
      <button disabled={busy || !bootstrapSecret} className="rounded-lg bg-emerald-700 px-4 py-2 text-white">Mở phiên seller</button>
    </form>
    {status && <p role="status" className="text-sm">{status}</p>}
  </main>;
}
