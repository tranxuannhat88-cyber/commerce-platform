"use client";

import { useMemo, useState } from "react";
import {
  Users,
  Building,
  Phone,
  Mail,
  MapPin,
  ShoppingBag,
  Send,
  Search,
  Plus,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { PhoneNormalizationService } from "@/lib/auth/phone";
import { formatVND, formatDateTime } from "@/lib/utils";
import { BusinessParty, PartyType } from "@/types";

export default function BusinessPartiesPage() {
  const { parties, orders, store, currentContext } = useCommerceStore();
  const [activeTab, setActiveTab] = useState<"ALL" | PartyType>("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const mergedParties = useMemo(() => {
    const getPhoneKey = (phone: string, fallbackId: string) => {
      const trimmed = (phone || "").trim();
      if (!trimmed) return `id:${fallbackId}`;
      return PhoneNormalizationService.normalize(trimmed) || trimmed;
    };

    const partyMap = new Map<string, BusinessParty>();
    for (const p of parties) {
      const key = getPhoneKey(p.phone, p.id);
      if (!partyMap.has(key)) {
        partyMap.set(key, { ...p });
      }
    }

    const relevantOrders = orders.filter((order) => {
      if (!order.customer_phone && !order.customer_name) return false;
      if (currentContext?.context_type === "ORGANIZATION") {
        return (
          order.organization_id === currentContext.actor_id ||
          (Boolean(store?.id) && order.store_id === store.id)
        );
      }
      return true;
    });

    const orderAggMap = new Map<
      string,
      {
        total_orders: number;
        total_spent: number;
        last_interacted_at?: string;
        name: string;
        phone: string;
        email?: string;
        full_address?: string;
        organization_id: string;
        created_at: string;
        updated_at: string;
      }
    >();

    for (const order of relevantOrders) {
      const key = getPhoneKey(order.customer_phone, order.id);
      const interactedAt = order.updated_at || order.created_at;
      const spentDelta = order.order_status !== "CANCELLED" ? order.total_amount || 0 : 0;
      const existingAgg = orderAggMap.get(key);

      if (!existingAgg) {
        orderAggMap.set(key, {
          total_orders: 1,
          total_spent: spentDelta,
          last_interacted_at: interactedAt,
          name: order.customer_name || "Khách hàng",
          phone: order.customer_phone || "",
          email: order.customer_email,
          full_address: order.shipping_address?.full_address,
          organization_id: order.organization_id || store?.organization_id || currentContext?.actor_id || "",
          created_at: order.created_at,
          updated_at: interactedAt,
        });
      } else {
        existingAgg.total_orders += 1;
        existingAgg.total_spent += spentDelta;
        if (interactedAt && (!existingAgg.last_interacted_at || interactedAt > existingAgg.last_interacted_at)) {
          existingAgg.last_interacted_at = interactedAt;
          existingAgg.updated_at = interactedAt;
        }
        if ((!existingAgg.name || existingAgg.name === "Khách hàng") && order.customer_name) {
          existingAgg.name = order.customer_name;
        }
        if (!existingAgg.email && order.customer_email) {
          existingAgg.email = order.customer_email;
        }
        if (!existingAgg.full_address && order.shipping_address?.full_address) {
          existingAgg.full_address = order.shipping_address.full_address;
        }
      }
    }

    for (const [key, agg] of orderAggMap.entries()) {
      const existingParty = partyMap.get(key);
      if (existingParty) {
        const latestInteraction =
          agg.last_interacted_at &&
          (!existingParty.last_interacted_at || agg.last_interacted_at > existingParty.last_interacted_at)
            ? agg.last_interacted_at
            : existingParty.last_interacted_at;
        partyMap.set(key, {
          ...existingParty,
          email: existingParty.email || agg.email,
          addresses:
            existingParty.addresses && existingParty.addresses.length > 0
              ? existingParty.addresses
              : agg.full_address
                ? [{ id: `addr_${key}`, label: "Giao hàng", full_address: agg.full_address, is_default: true }]
                : existingParty.addresses,
          total_orders: Math.max(existingParty.total_orders || 0, agg.total_orders),
          total_spent: Math.max(existingParty.total_spent || 0, agg.total_spent),
          last_interacted_at: latestInteraction,
        });
      } else {
        partyMap.set(key, {
          id: `party_order_${key}`,
          organization_id: agg.organization_id,
          type: "CUSTOMER",
          name: agg.name,
          phone: agg.phone,
          email: agg.email,
          addresses: agg.full_address
            ? [{ id: `addr_${key}`, label: "Giao hàng", full_address: agg.full_address, is_default: true }]
            : undefined,
          total_orders: agg.total_orders,
          total_spent: agg.total_spent,
          total_quotations: 0,
          last_interacted_at: agg.last_interacted_at,
          created_at: agg.created_at,
          updated_at: agg.updated_at,
        });
      }
    }

    return Array.from(partyMap.values()).sort((a, b) => {
      const timeA = a.last_interacted_at || a.updated_at || a.created_at || "";
      const timeB = b.last_interacted_at || b.updated_at || b.created_at || "";
      return timeB.localeCompare(timeA);
    });
  }, [parties, orders, store?.id, store?.organization_id, currentContext?.actor_id, currentContext?.context_type]);

  const filteredParties = mergedParties.filter((p) => {
    const matchTab = activeTab === "ALL" || p.type === activeTab;
    const matchSearch =
      p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (p.company_name && p.company_name.toLowerCase().includes(searchQuery.toLowerCase())) ||
      p.phone.includes(searchQuery);
    return matchTab && matchSearch;
  });

  return (
    <div className="space-y-6">
      {/* Title */}
      <div>
        <h2 className="text-xl md:text-2xl font-black text-neutral-900 dark:text-neutral-100">
          Khách Hàng & Đối Tác Kinh Doanh (Parties)
        </h2>
        <p className="text-xs text-neutral-500 mt-0.5">
          Danh bạ thống nhất: Một đối tác có thể vừa là Khách mua hàng vừa là Nhà cung cấp
        </p>
      </div>

      {/* Tabs & Search */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 bg-neutral-200/60 dark:bg-neutral-800 rounded-xl">
          {(["ALL", "CUSTOMER", "SUPPLIER", "BOTH"] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                activeTab === tab
                  ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-xs"
                  : "text-neutral-500 hover:text-neutral-900"
              }`}
            >
              {tab === "ALL" && `Tất cả (${mergedParties.length})`}
              {tab === "CUSTOMER" && `Khách mua`}
              {tab === "SUPPLIER" && `Nhà cung cấp`}
              {tab === "BOTH" && `Hai chiều`}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
          <input
            type="text"
            placeholder="Tìm theo tên, công ty, SĐT..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100"
          />
        </div>
      </div>

      {/* Parties Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredParties.map((party) => (
          <div
            key={party.id}
            className="p-5 bg-white dark:bg-neutral-900 rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300">
                  {party.type}
                </span>
                <span className="text-[10px] text-neutral-400">
                  {party.last_interacted_at ? formatDateTime(party.last_interacted_at) : "Mới tương tác"}
                </span>
              </div>

              <div className="mt-2">
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100">
                  {party.name}
                </h3>
                {party.company_name && (
                  <p className="text-xs text-neutral-500 flex items-center gap-1 mt-0.5">
                    <Building className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <span className="truncate">{party.company_name}</span>
                  </p>
                )}
              </div>

              <div className="mt-3 space-y-1 text-xs text-neutral-600 dark:text-neutral-400">
                <p className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-neutral-400" />
                  <span>{party.phone}</span>
                </p>
                {party.email && (
                  <p className="flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-neutral-400" />
                    <span>{party.email}</span>
                  </p>
                )}
                {party.addresses?.[0] && (
                  <p className="flex items-center gap-1.5 text-[11px] text-neutral-500 line-clamp-1">
                    <MapPin className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                    <span>{party.addresses[0].full_address}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between text-xs">
              <div>
                <span className="text-neutral-400 text-[10px]">Tổng chi tiêu:</span>
                <p className="font-black text-emerald-600">{formatVND(party.total_spent)}</p>
              </div>
              <div className="text-right">
                <span className="text-neutral-400 text-[10px]">Đơn hàng:</span>
                <p className="font-bold text-neutral-800 dark:text-neutral-200">{party.total_orders} đơn</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
