"use client";

import { DarkSelect } from "@/components/shared/dark-select";
import { FieldErrorPopover, scrollAndFocusField } from "@/components/shared/field-error-popover";
import { getSafeCurrentPosition } from "@/lib/client/safe-geolocation";

import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  Store as StoreIcon,
  QrCode,
  ExternalLink,
  Save,
  CreditCard,
  Building,
  Truck,
  Sparkles,
  ShieldCheck,
  Plus,
  Trash2,
  Pencil,
  CheckCircle2,
  AlertCircle,
  FileText,
  Landmark,
  ArrowRight,
  Layout,
  Eye,
  Share2,
  Sliders,
  Palette,
  MapPin,
  Navigation,
  Lock,
} from "lucide-react";
import { useCommerceStore } from "@/lib/db/store";
import { slugify } from "@/lib/utils";
import { VIETNAM_PROVINCES } from "@/lib/vietnam-locations";
import { CopyButton } from "@/components/shared/copy-button";
import { QRModal } from "@/components/shared/qr-modal";
import { AppUrlService } from "@/lib/services/url";
import {
  ActorPaymentAccount,
  PaymentMethodType,
  FulfillmentMethodType,
  StorePaymentSettings,
  StoreFulfillmentSettings,
  StoreTemplate,
} from "@/types";
import { PaymentSettingsService } from "@/lib/services/payment-settings-service";
import { FulfillmentService } from "@/lib/services/fulfillment-service";

const BANK_OPTIONS = [
  { bin: "970422", shortName: "MBBank", name: "Ngân Hàng TMCP Quân Đội (MBBank)", label: "MBBank (Ngân Hàng Quân Đội)" },
  { bin: "970436", shortName: "Vietcombank", name: "Ngân Hàng TMCP Ngoại Thương Việt Nam (Vietcombank)", label: "Vietcombank (Ngoại Thương Việt Nam)" },
  { bin: "970407", shortName: "Techcombank", name: "Ngân Hàng TMCP Kỹ Thương Việt Nam (Techcombank)", label: "Techcombank (Kỹ Thương)" },
  { bin: "970415", shortName: "VietinBank", name: "Ngân Hàng TMCP Công Thương Việt Nam (VietinBank)", label: "VietinBank (Công Thương)" },
  { bin: "970418", shortName: "BIDV", name: "Ngân Hàng TMCP Đầu Tư & Phát Triển (BIDV)", label: "BIDV (Đầu Tư & Phát Triển)" },
  { bin: "970405", shortName: "Agribank", name: "Ngân Hàng Nông Nghiệp & Phát Triển Nông Thôn (Agribank)", label: "Agribank (Nông Nghiệp)" },
] as const;

type ActiveTab =
  | "INFO"
  | "PAYMENT_METHODS"
  | "PAYMENT_ACCOUNTS"
  | "FULFILLMENT"
  | "POLICIES";

export default function StoreSettingsPage() {
  const {
    store,
    organization,
    currentContext,
    personalActor,
    updateStore,
    paymentAccounts,
    addPaymentAccount,
    updatePaymentAccount,
    deletePaymentAccount,
    setDefaultPaymentAccount,
  } = useCommerceStore();

  const [activeTab, setActiveTab] = useState<ActiveTab>("INFO");

  // Tab 1: Info State
  const [storeName, setStoreName] = useState(store.store_name || "");
  const [slug, setSlug] = useState(store.slug || "");
  const [description, setDescription] = useState(store.description || "");
  const [phone, setPhone] = useState(store.phone || "");
  const [email, setEmail] = useState(store.email || "");
  const [address, setAddress] = useState(store.address || "");

  // Tab 3: Store Payment Methods State
  const [paymentSettings, setPaymentSettings] = useState<StorePaymentSettings>(
    store.advanced_payment_settings || PaymentSettingsService.getStorePaymentSettings(store)
  );

  // Tab 4: Payment Accounts State & Add Modal
  const [showAddAccountModal, setShowAddAccountModal] = useState(false);
  const [newAccBankBin, setNewAccBankBin] = useState("970422");
  const [newAccBankName, setNewAccBankName] = useState("Ngân Hàng TMCP Quân Đội (MBBank)");
  const [newAccShortName, setNewAccShortName] = useState("MBBank");
  const [newAccNumber, setNewAccNumber] = useState("");
  const [newAccName, setNewAccName] = useState("");
  const [newAccQrUrl, setNewAccQrUrl] = useState("");
  const [newAccIsDefault, setNewAccIsDefault] = useState(false);

  // Tab 4: Edit Payment Account Modal
  const [editingAccount, setEditingAccount] = useState<ActorPaymentAccount | null>(null);
  const [editAccBankBin, setEditAccBankBin] = useState("970422");
  const [editAccBankName, setEditAccBankName] = useState("Ngân Hàng TMCP Quân Đội (MBBank)");
  const [editAccShortName, setEditAccShortName] = useState("MBBank");
  const [editAccNumber, setEditAccNumber] = useState("");
  const [editAccName, setEditAccName] = useState("");
  const [editAccQrUrl, setEditAccQrUrl] = useState("");
  const [editAccIsDefault, setEditAccIsDefault] = useState(false);
  const [isSavingAccount, setIsSavingAccount] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const savingAccountRef = useRef(false);
  const [accountModalError, setAccountModalError] = useState<string | null>(null);
  const [accountFeedback, setAccountFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Tab 5: Fulfillment State
  const [fulfillmentSettings, setFulfillmentSettings] = useState<StoreFulfillmentSettings>(
    store.advanced_fulfillment_settings || FulfillmentService.getStoreFulfillmentSettings(store)
  );

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [storeProvince, setStoreProvince] = useState<string>(store.public_settings?.province || "");
  const [storeLat, setStoreLat] = useState<number | undefined>(store.public_settings?.latitude);
  const [storeLng, setStoreLng] = useState<number | undefined>(store.public_settings?.longitude);
  const [isLocatingStore, setIsLocatingStore] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{
    field: "storeName" | "slug";
    message: string;
    pulseKey: number;
  } | null>(null);
  const [slugCheck, setSlugCheck] = useState<{
    status: "idle" | "checking" | "available" | "taken";
    slug: string;
    suggestions: string[];
  }>({ status: "idle", slug: "", suggestions: [] });
  const storeNameInputRef = useRef<HTMLInputElement | null>(null);
  const slugInputRef = useRef<HTMLInputElement | null>(null);
  const lastHydratedStoreKeyRef = useRef<string>("");
  const [showQR, setShowQR] = useState(false);

  const storeUrl = AppUrlService.getStoreUrl(slug);

  const storeSnapshotKey = (s: typeof store) =>
    JSON.stringify({
      id: s.id,
      updated_at: s.updated_at,
      store_name: s.store_name,
      slug: s.slug,
      description: s.description,
      phone: s.phone,
      email: s.email,
      address: s.address,
      province: s.public_settings?.province,
      lat: s.public_settings?.latitude,
      lng: s.public_settings?.longitude,
      pay: s.advanced_payment_settings,
      ff: s.advanced_fulfillment_settings,
      ship: s.shipping_settings,
    });

  // Synchronize with store updates only when not dirty
  useEffect(() => {
    if (!store || isDirty) return;
    const key = storeSnapshotKey(store);
    if (key === lastHydratedStoreKeyRef.current) return;
    lastHydratedStoreKeyRef.current = key;
    if (store.store_name !== undefined) setStoreName(store.store_name || "");
    if (store.slug !== undefined) setSlug(store.slug || "");
    if (store.description !== undefined) setDescription(store.description || "");
    if (store.phone !== undefined) setPhone(store.phone || "");
    if (store.email !== undefined) setEmail(store.email || "");
    if (store.address !== undefined) setAddress(store.address || "");
    setStoreProvince(store.public_settings?.province || "");
    setStoreLat(store.public_settings?.latitude);
    setStoreLng(store.public_settings?.longitude);
    if (store.advanced_payment_settings) {
      setPaymentSettings(store.advanced_payment_settings);
    } else {
      setPaymentSettings(PaymentSettingsService.getStorePaymentSettings(store));
    }
    if (store.advanced_fulfillment_settings) {
      setFulfillmentSettings(store.advanced_fulfillment_settings);
    } else {
      setFulfillmentSettings(FulfillmentService.getStoreFulfillmentSettings(store));
    }
  }, [store, isDirty]);

  const isSlugLocked = Boolean(
    store.slug && store.slug.trim() && store.slug.trim().toLowerCase() !== "auto"
  );

  const triggerFieldError = (field: "storeName" | "slug", message: string) => {
    setActiveTab("INFO");
    setFieldError((prev) => ({
      field,
      message,
      pulseKey: (prev?.pulseKey || 0) + 1,
    }));
    window.requestAnimationFrame(() => {
      const target = field === "storeName" ? storeNameInputRef.current : slugInputRef.current;
      scrollAndFocusField(target);
    });
  };

  useEffect(() => {
    if (isSlugLocked) {
      setSlugCheck({ status: "idle", slug: "", suggestions: [] });
      return;
    }
    const clean = slugify(slug.trim());
    if (!clean) {
      setSlugCheck({ status: "idle", slug: "", suggestions: [] });
      return;
    }
    const controller = new AbortController();
    setSlugCheck((prev) => ({ status: "checking", slug: clean, suggestions: prev.slug === clean ? prev.suggestions : [] }));
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/sync/store?check_slug=${encodeURIComponent(clean)}&exclude_store_id=${encodeURIComponent(store.id || "")}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (!res.ok) return;
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (data?.available) {
          setSlugCheck({ status: "available", slug: clean, suggestions: [] });
        } else {
          setSlugCheck({
            status: "taken",
            slug: clean,
            suggestions: Array.isArray(data?.suggestions) ? data.suggestions : [],
          });
        }
      } catch {
        // ignore aborted or transient network errors
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [slug, isSlugLocked, store.id]);

  const handleStoreNameChange = (val: string) => {
    if (savingRef.current) return;
    setIsDirty(true);
    setSavedSuccess(false);
    setStoreName(val);
    if (fieldError?.field === "storeName") setFieldError(null);
    if (!isSlugLocked) {
      const autoOldSlug = slugify(storeName);
      if (!slug || slug === autoOldSlug) {
        setSlug(slugify(val));
        if (fieldError?.field === "slug") setFieldError(null);
      }
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return;
    savingRef.current = true;
    setIsDirty(true);
    setSavedSuccess(false);
    setSaveError(null);
    setFieldError(null);
    setIsSaving(true);

    const trimmedName = storeName.trim();
    const cleanSlug = isSlugLocked ? store.slug.trim() : slugify(slug.trim());
    if (!trimmedName) {
      savingRef.current = false;
      setIsSaving(false);
      setSavedSuccess(false);
      triggerFieldError("storeName", "Vui lòng nhập Tên cửa hàng / thương hiệu của bạn.");
      return;
    }
    if (!cleanSlug) {
      savingRef.current = false;
      setIsSaving(false);
      setSavedSuccess(false);
      triggerFieldError("slug", "Vui lòng nhập Đường dẫn trang cửa hàng hợp lệ.");
      return;
    }
    if (!isSlugLocked && slugCheck.status === "taken" && slugCheck.slug === cleanSlug) {
      savingRef.current = false;
      setIsSaving(false);
      setSavedSuccess(false);
      triggerFieldError(
        "slug",
        `Địa chỉ /s/${cleanSlug} đã có cửa hàng khác dùng. Hãy chọn gợi ý bên dưới hoặc đổi tên khác.`
      );
      return;
    }

    try {
      const thresholdVal = Number(fulfillmentSettings.free_shipping_threshold || 0);
      const hasFreeThreshold = Number.isFinite(thresholdVal) && thresholdVal > 0;
      const normalizedFulfillmentSettings: StoreFulfillmentSettings = {
        ...fulfillmentSettings,
        free_shipping_threshold: hasFreeThreshold ? thresholdVal : 0,
        enable_free_threshold: hasFreeThreshold,
        fee_rule_type:
          fulfillmentSettings.fee_rule_type === "FREE" ||
          fulfillmentSettings.fee_rule_type === "QUOTE_LATER" ||
          fulfillmentSettings.fee_rule_type === "ZONE"
            ? fulfillmentSettings.fee_rule_type
            : hasFreeThreshold
            ? "FREE_THRESHOLD"
            : "FIXED",
      };

      const saved = await updateStore({
        store_name: storeName.trim(),
        slug: cleanSlug,
        description: description.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        public_settings: {
          ...(store.public_settings || {
            show_logo: true,
            show_description: true,
            show_region: true,
            show_full_address: true,
            show_business_phone: true,
            show_business_email: false,
            show_website: true,
            show_products: true,
            show_services: true,
            show_active_offers: true,
            show_policies: true,
            show_reputation: true,
          }),
          province: storeProvince || undefined,
          latitude: storeLat,
          longitude: storeLng,
        },
        advanced_payment_settings: paymentSettings,
        advanced_fulfillment_settings: normalizedFulfillmentSettings,
        fulfillment_settings: normalizedFulfillmentSettings,
      });
      lastHydratedStoreKeyRef.current = storeSnapshotKey(saved);
      setSlug(saved.slug || cleanSlug);
      setIsDirty(false);
      setSaveError(null);
      setSavedSuccess(true);
    } catch (err) {
      setSavedSuccess(false);
      const errMsg = err instanceof Error ? err.message : "Không thể lưu cấu hình cửa hàng lên máy chủ.";
      const lower = errMsg.toLowerCase();
      if (lower.includes("đường dẫn") || lower.includes("slug") || lower.includes("đã được sử dụng")) {
        triggerFieldError("slug", errMsg);
        if (!isSlugLocked && cleanSlug) {
          fetch(`/api/sync/store?check_slug=${encodeURIComponent(cleanSlug)}&exclude_store_id=${encodeURIComponent(store.id || "")}`, {
            cache: "no-store",
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data && !data.available) {
                setSlugCheck({
                  status: "taken",
                  slug: cleanSlug,
                  suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
                });
              }
            })
            .catch(() => {});
        }
      } else if (lower.includes("tên cửa hàng") || lower.includes("store name")) {
        triggerFieldError("storeName", errMsg);
      } else {
        setSaveError(errMsg);
      }
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const normalizeHolderName = (raw: string): string =>
    raw
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();

  const validateAccountForm = ({
    bankBin,
    rawNumber,
    rawName,
    excludeId,
  }: {
    bankBin: string;
    rawNumber: string;
    rawName: string;
    excludeId?: string;
  }): { ok: true; accountNumber: string; accountName: string } | { ok: false; error: string } => {
    const cleanNumber = rawNumber.trim();
    const cleanName = normalizeHolderName(rawName);
    if (!cleanNumber && !cleanName) {
      return { ok: false, error: "Vui lòng nhập đầy đủ Số tài khoản ngân hàng và Tên chủ tài khoản." };
    }
    if (!cleanNumber) {
      return { ok: false, error: "Vui lòng nhập Số tài khoản ngân hàng." };
    }
    if (!/^\d{6,20}$/.test(cleanNumber)) {
      return {
        ok: false,
        error: "Số tài khoản ngân hàng phải gồm 6–20 chữ số (không chứa chữ, dấu cách hoặc ký tự có dấu).",
      };
    }
    if (!cleanName) {
      return { ok: false, error: "Vui lòng nhập Tên chủ tài khoản." };
    }
    if (cleanName.length < 2) {
      return { ok: false, error: "Tên chủ tài khoản tối thiểu 2 ký tự." };
    }
    const existingTarget = excludeId ? paymentAccounts.find((a) => a.id === excludeId) : undefined;
    const bankOrNumberUnchanged =
      Boolean(existingTarget) &&
      existingTarget!.bank_bin === bankBin &&
      existingTarget!.account_number.trim() === cleanNumber;
    const isDuplicate =
      !bankOrNumberUnchanged &&
      paymentAccounts.some(
        (a) => a.id !== excludeId && a.bank_bin === bankBin && a.account_number.trim() === cleanNumber
      );
    if (isDuplicate) {
      return { ok: false, error: "Tài khoản ngân hàng này đã tồn tại trong danh sách." };
    }
    return { ok: true, accountNumber: cleanNumber, accountName: cleanName };
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAccountRef.current || isSavingAccount) return;

    const validation = validateAccountForm({
      bankBin: newAccBankBin,
      rawNumber: newAccNumber,
      rawName: newAccName,
    });
    if (!validation.ok) {
      setAccountModalError(validation.error);
      return;
    }

    savingAccountRef.current = true;
    setIsSavingAccount(true);
    setAccountModalError(null);
    setAccountFeedback(null);
    setSaveError(null);
    try {
      const resolvedActorId =
        store.owner_actor_id ||
        store.organization_id ||
        (currentContext.actor_id && currentContext.actor_id !== "actor_empty" ? currentContext.actor_id : "") ||
        (personalActor.id && personalActor.id !== "actor_empty" ? personalActor.id : "") ||
        organization.id;
      const acc = await addPaymentAccount({
        actor_id: resolvedActorId,
        actor_type: currentContext.context_type === "ORGANIZATION" ? "ORGANIZATION" : "PERSONAL",
        bank_bin: newAccBankBin,
        bank_name: newAccBankName,
        bank_short_name: newAccShortName,
        account_number: validation.accountNumber,
        account_name: validation.accountName,
        qr_image_url: newAccQrUrl || undefined,
        qr_template: "compact",
        is_default: newAccIsDefault,
        verification_status: "UNVERIFIED",
      });

      if (acc.is_default) {
        setPaymentSettings((prev) => ({
          ...prev,
          default_payment_account_id: acc.id,
        }));
      }

      setNewAccNumber("");
      setNewAccName("");
      setNewAccQrUrl("");
      setNewAccIsDefault(false);
      setShowAddAccountModal(false);
      setAccountFeedback({
        type: "success",
        message: `Đã thêm tài khoản ${newAccShortName} • ${validation.accountNumber} thành công!`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không thể lưu tài khoản thanh toán.";
      setAccountModalError(msg);
      setSaveError(msg);
    } finally {
      savingAccountRef.current = false;
      setIsSavingAccount(false);
    }
  };

  const handleOpenEditAccount = (acc: ActorPaymentAccount) => {
    setSaveError(null);
    setAccountModalError(null);
    setAccountFeedback(null);
    setEditingAccount(acc);
    setEditAccBankBin(acc.bank_bin);
    setEditAccBankName(acc.bank_name);
    setEditAccShortName(acc.bank_short_name);
    setEditAccNumber(acc.account_number);
    setEditAccName(acc.account_name);
    setEditAccQrUrl(acc.qr_image_url || "");
    setEditAccIsDefault(
      paymentSettings.default_payment_account_id === acc.id ||
        (!paymentSettings.default_payment_account_id && acc.is_default)
    );
  };

  const handleUpdateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || savingAccountRef.current || isSavingAccount) return;

    const validation = validateAccountForm({
      bankBin: editAccBankBin,
      rawNumber: editAccNumber,
      rawName: editAccName,
      excludeId: editingAccount.id,
    });
    if (!validation.ok) {
      setAccountModalError(validation.error);
      return;
    }

    savingAccountRef.current = true;
    setAccountModalError(null);
    setAccountFeedback(null);
    setSaveError(null);
    setIsSavingAccount(true);
    try {
      await updatePaymentAccount(editingAccount.id, {
        bank_bin: editAccBankBin,
        bank_name: editAccBankName,
        bank_short_name: editAccShortName,
        account_number: validation.accountNumber,
        account_name: validation.accountName,
        qr_image_url: editAccQrUrl || undefined,
        is_default: editAccIsDefault,
      });

      if (editAccIsDefault) {
        setPaymentSettings((prev) => ({
          ...prev,
          default_payment_account_id: editingAccount.id,
        }));
      }

      setEditingAccount(null);
      setAccountFeedback({
        type: "success",
        message: `Đã cập nhật tài khoản ${editAccShortName} • ${validation.accountNumber} thành công!`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không thể cập nhật tài khoản thanh toán.";
      setAccountModalError(msg);
      setSaveError(msg);
    } finally {
      savingAccountRef.current = false;
      setIsSavingAccount(false);
    }
  };

  const togglePaymentMethod = (method: PaymentMethodType) => {
    if (savingRef.current) return;
    setIsDirty(true);
    setSavedSuccess(false);
    const isCurrentlyEnabled = paymentSettings.enabled_methods.includes(method);
    const newEnabled = isCurrentlyEnabled
      ? paymentSettings.enabled_methods.filter((m) => m !== method)
      : [...paymentSettings.enabled_methods, method];

    setPaymentSettings({
      ...paymentSettings,
      enabled_methods: newEnabled,
    });
  };

  const toggleFulfillmentMethod = (method: FulfillmentMethodType) => {
    if (savingRef.current) return;
    setIsDirty(true);
    setSavedSuccess(false);
    const isCurrentlyEnabled = fulfillmentSettings.enabled_methods.includes(method);
    const newEnabled = isCurrentlyEnabled
      ? fulfillmentSettings.enabled_methods.filter((m) => m !== method)
      : [...fulfillmentSettings.enabled_methods, method];

    setFulfillmentSettings({
      ...fulfillmentSettings,
      enabled_methods: newEnabled,
    });
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Title & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-blue-600" />
            <h1 className="text-xl sm:text-2xl font-black text-neutral-900 dark:text-neutral-100">
              Thiết lập cửa hàng
            </h1>
          </div>
          <p className="text-xs text-neutral-500 mt-1">
            Cấu hình thông tin, giao diện, thanh toán, tài khoản nhận tiền, vận chuyển và chính sách cửa hàng.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Link
            href="/my-store"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
          >
            <StoreIcon className="w-4 h-4 text-blue-600" />
            <span>Xem Cửa hàng của tôi</span>
          </Link>
          <button
            type="button"
            onClick={() => setShowQR(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 text-neutral-800 dark:text-neutral-200 transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-blue-600" />
            <span>Mã QR</span>
          </button>
          <CopyButton text={storeUrl} label="Copy Link Cửa Hàng" className="py-2 text-xs" />
          <Link
            href={`/s/${slug || "invamax-workspace"}`}
            target="_blank"
            title="Mở trang cửa hàng công khai trong tab mới"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white shadow-xs transition-colors"
          >
            <span>Mở trang công khai</span>
            <ExternalLink className="w-4 h-4" />
          </Link>
        </div>
      </div>

      {saveError && (
        <div role="alert" className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-xs font-bold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{saveError}</span>
        </div>
      )}

      {savedSuccess && (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 text-emerald-800 dark:text-emerald-200 text-xs font-bold flex items-center gap-2 animate-in fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Đã lưu thành công toàn bộ thiết lập Cửa hàng!</span>
        </div>
      )}

      {/* Navigation Tabs (5 Business Tabs) */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-neutral-100 dark:bg-neutral-800 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab("INFO")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "INFO"
              ? "bg-white dark:bg-neutral-900 text-blue-600 shadow-xs"
              : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900"
          }`}
        >
          <Building className="w-4 h-4" />
          <span>1. Thông Tin Cửa Hàng</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("PAYMENT_METHODS")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "PAYMENT_METHODS"
              ? "bg-white dark:bg-neutral-900 text-blue-600 shadow-xs"
              : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900"
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>2. Phương Thức Thanh Toán</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("PAYMENT_ACCOUNTS")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "PAYMENT_ACCOUNTS"
              ? "bg-white dark:bg-neutral-900 text-blue-600 shadow-xs"
              : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900"
          }`}
        >
          <Landmark className="w-4 h-4" />
          <span>3. Tài Khoản Nhận Tiền</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("FULFILLMENT")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "FULFILLMENT"
              ? "bg-white dark:bg-neutral-900 text-blue-600 shadow-xs"
              : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900"
          }`}
        >
          <Truck className="w-4 h-4" />
          <span>4. Vận Chuyển & Giao Hàng</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("POLICIES")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all whitespace-nowrap cursor-pointer ${
            activeTab === "POLICIES"
              ? "bg-white dark:bg-neutral-900 text-blue-600 shadow-xs"
              : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900"
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>5. Chính Sách & Điều Khoản</span>
        </button>
      </div>

      {/* FORM TABS: INFO, PAYMENT METHODS, PAYMENT ACCOUNTS, FULFILLMENT, POLICIES */}
      <form onSubmit={handleSaveAll} noValidate onChangeCapture={() => { if (savingRef.current) return; setIsDirty(true); setSavedSuccess(false); }} className="space-y-6">
        <fieldset disabled={isSaving} className="space-y-6 disabled:opacity-75">
        {/* TAB 1: STORE BASIC INFO */}
        {activeTab === "INFO" && (
          <div className="space-y-6 animate-in fade-in">
            <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
              <div>
                <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                  <StoreIcon className="w-4 h-4 text-blue-600" />
                  <span>Thông tin cửa hàng công khai</span>
                </h3>
                <p className="text-xs text-neutral-500 mt-1">
                  Đây là những thông tin khách hàng sẽ nhìn thấy khi truy cập trang cửa hàng của bạn.
                </p>
              </div>

              {/* Visual Direct Editing Notice & Deep-link */}
              <div className="p-4 rounded-2xl bg-teal-50/70 dark:bg-teal-950/40 border border-teal-200/80 dark:border-teal-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-[#00B894] text-white flex items-center justify-center font-bold text-sm shrink-0 shadow-2xs overflow-hidden">
                    {store.logo_url ? (
                      <img src={store.logo_url} alt="Logo" className="w-full h-full object-cover" />
                    ) : (
                      <span>
                        {(storeName || "Store")
                          .split(" ")
                          .map((w) => w[0])
                          .filter(Boolean)
                          .slice(0, 2)
                          .join("")
                          .toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="text-xs font-bold text-neutral-900 dark:text-neutral-100">
                      Logo, Ảnh bìa & Giao diện cửa hàng
                    </div>
                    <p className="text-[11px] text-neutral-500">
                      Tùy chỉnh Logo, Ảnh bìa, Màu sắc thương hiệu và Bố cục trực quan tại &quot;Cửa hàng của tôi&quot;.
                    </p>
                  </div>
                </div>
                <Link
                  href="/my-store"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00B894] hover:bg-[#00a884] text-white text-xs font-bold transition-colors shrink-0 shadow-2xs self-start sm:self-auto"
                >
                  <span>Chỉnh sửa trực quan ↗</span>
                </Link>
              </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="relative">
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Tên cửa hàng / thương hiệu *
                    </label>
                    <div
                      key={fieldError?.field === "storeName" ? `name-err-${fieldError.pulseKey}` : "name-ok"}
                      className={`relative ${fieldError?.field === "storeName" ? "animate-field-shake" : ""}`}
                    >
                      <FieldErrorPopover
                        message={fieldError?.field === "storeName" ? fieldError.message : null}
                        onDismiss={() => setFieldError(null)}
                      />
                      <input
                        ref={storeNameInputRef}
                        type="text"
                        required
                        value={storeName}
                        onChange={(e) => handleStoreNameChange(e.target.value)}
                        className={`w-full px-3.5 py-2.5 rounded-xl border text-xs font-bold outline-none transition-all ${
                          fieldError?.field === "storeName"
                            ? "border-red-500 ring-2 ring-red-500/35 bg-red-50/40 dark:bg-red-950/20"
                            : "border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 focus:border-[#00A88F] focus:ring-2 focus:ring-[#00A88F]/25"
                        }`}
                      />
                    </div>
                  </div>

                  <div className="relative">
                    <div className="flex items-center justify-between mb-1">
                      <label className="block font-bold text-neutral-700 dark:text-neutral-300">
                        Đường dẫn trang cửa hàng *
                      </label>
                      {isSlugLocked && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-[10px] font-bold text-neutral-500 dark:text-neutral-400">
                          <Lock className="w-3 h-3" />
                          <span>Cố định</span>
                        </span>
                      )}
                    </div>
                    <div
                      key={fieldError?.field === "slug" ? `slug-err-${fieldError.pulseKey}` : "slug-ok"}
                      className={`relative ${fieldError?.field === "slug" ? "animate-field-shake" : ""}`}
                    >
                      <FieldErrorPopover
                        message={fieldError?.field === "slug" ? fieldError.message : null}
                        onDismiss={() => setFieldError(null)}
                      />
                      <div
                        className={`flex items-center rounded-xl transition-all ${
                          fieldError?.field === "slug" || (!isSlugLocked && slugCheck.status === "taken")
                            ? "ring-2 ring-red-500/35"
                            : !isSlugLocked && slugCheck.status === "available"
                            ? "ring-2 ring-emerald-500/25"
                            : ""
                        }`}
                      >
                        <span
                          className={`px-3 py-2.5 bg-neutral-100 dark:bg-neutral-800 border border-r-0 rounded-l-xl text-neutral-500 dark:text-neutral-400 font-mono text-[11px] ${
                            fieldError?.field === "slug" || (!isSlugLocked && slugCheck.status === "taken")
                              ? "border-red-500"
                              : !isSlugLocked && slugCheck.status === "available"
                              ? "border-emerald-500/60"
                              : "border-neutral-200 dark:border-neutral-700"
                          }`}
                        >
                          /s/
                        </span>
                        <input
                          ref={slugInputRef}
                          type="text"
                          required
                          readOnly={isSlugLocked}
                          disabled={isSlugLocked}
                          value={isSlugLocked ? store.slug : slug}
                          onChange={(e) => {
                            if (!isSlugLocked) {
                              setSlug(e.target.value);
                              if (fieldError?.field === "slug") setFieldError(null);
                            }
                          }}
                          className={`w-full px-3.5 py-2.5 rounded-r-xl border font-mono text-xs outline-none transition-colors ${
                            isSlugLocked
                              ? "border-neutral-200 dark:border-neutral-700 bg-neutral-100/80 dark:bg-neutral-800/50 text-neutral-500 dark:text-neutral-400 cursor-not-allowed select-all"
                              : fieldError?.field === "slug" || slugCheck.status === "taken"
                              ? "border-red-500 bg-red-50/30 dark:bg-red-950/20"
                              : slugCheck.status === "available"
                              ? "border-emerald-500/60 bg-neutral-50 dark:bg-neutral-800"
                              : "border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 focus:border-[#00A88F]"
                          }`}
                        />
                      </div>
                    </div>

                    {isSlugLocked ? (
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1">
                        Đường dẫn đã được cố định sau lần tạo đầu tiên và không thể sửa để giữ ổn định mã QR &amp; link đã chia sẻ.
                      </p>
                    ) : slugCheck.status === "checking" ? (
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1.5">
                        Đang kiểm tra địa chỉ cửa hàng...
                      </p>
                    ) : slugCheck.status === "available" ? (
                      <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1.5 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Địa chỉ /s/{slugCheck.slug} có thể dùng (sẽ cố định sau khi lưu).</span>
                      </p>
                    ) : slugCheck.status === "taken" ? (
                      <div className="mt-1.5 space-y-1.5">
                        <p className="text-[11px] font-semibold text-red-600 dark:text-red-400">
                          Địa chỉ /s/{slugCheck.slug} đã có cửa hàng khác dùng. Hãy nhập tên khác hoặc chọn nhanh:
                        </p>
                        {slugCheck.suggestions.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {slugCheck.suggestions.map((suggestion) => (
                              <button
                                key={suggestion}
                                type="button"
                                onClick={() => {
                                  setSlug(suggestion);
                                  setIsDirty(true);
                                  setSavedSuccess(false);
                                  setFieldError(null);
                                  setSaveError(null);
                                }}
                                className="px-2.5 py-1 rounded-lg bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#007C73] dark:text-[#00D1C2] hover:bg-teal-100 dark:hover:bg-teal-900/60 font-mono text-[11px] font-bold transition-colors cursor-pointer"
                              >
                                /s/{suggestion}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mt-1">
                        Đường dẫn này sẽ được cố định vĩnh viễn sau khi bạn lưu lần đầu.
                      </p>
                    )}
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Giới thiệu ngắn
                    </label>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs resize-none"
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Số điện thoại công khai
                    </label>
                    <input
                      type="text"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                    />
                    <p className="text-[10px] text-neutral-400 mt-1">
                      Thông tin này có thể được hiển thị cho khách hàng trên Trang cửa hàng.
                    </p>
                  </div>

                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Email công khai
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                    />
                    <p className="text-[10px] text-neutral-400 mt-1">
                      Thông tin này có thể được hiển thị cho khách hàng trên Trang cửa hàng.
                    </p>
                  </div>

                  <div className="md:col-span-2">
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Địa chỉ cửa hàng
                    </label>
                    <input
                      type="text"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 text-xs"
                    />
                    <p className="text-[10px] text-neutral-400 mt-1">
                      Thông tin này có thể được hiển thị cho khách hàng trên Trang cửa hàng.
                    </p>
                  </div>

                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Tỉnh / Thành phố
                    </label>
                    <DarkSelect
                      value={storeProvince}
                      options={[
                        { value: "", label: "-- Chọn Tỉnh / Thành phố --" },
                        ...VIETNAM_PROVINCES.map((prov) => ({ value: prov.code, label: prov.name })),
                      ]}
                      onChange={(val) => {
                        setStoreProvince(val);
                        setIsDirty(true);
                        setSavedSuccess(false);
                      }}
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                      Xác nhận vị trí cửa hàng
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={isLocatingStore}
                        onClick={async () => {
                          setSaveError(null);
                          setIsLocatingStore(true);
                          try {
                            const { lat, lng } = await getSafeCurrentPosition({ enableHighAccuracy: false, timeout: 10000 });
                            setStoreLat(lat);
                            setStoreLng(lng);
                            try {
                              const res = await fetch(`/api/location/reverse?lat=${lat}&lng=${lng}`, { cache: "no-store" });
                              const data = res.ok ? await res.json() : null;
                              if (data?.success) {
                                if (data.address && !address.trim()) setAddress(String(data.address));
                                if (data.province_code) setStoreProvince(String(data.province_code));
                              }
                            } catch {
                              // ignore reverse geocode errors
                            }
                            setIsDirty(true);
                            setSavedSuccess(false);
                          } catch {
                            setSaveError("Không thể lấy vị trí. Vui lòng cấp quyền vị trí cho trình duyệt.");
                          } finally {
                            setIsLocatingStore(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-[#E6F7F4] dark:hover:bg-teal-950/40 border border-neutral-200 dark:border-neutral-700 text-xs font-bold text-neutral-800 dark:text-neutral-200 cursor-pointer disabled:opacity-50"
                      >
                        <Navigation className="w-3.5 h-3.5 text-[#00A88F]" />
                        <span>{isLocatingStore ? "Đang lấy vị trí..." : "Lấy vị trí"}</span>
                      </button>
                      {typeof storeLat === "number" && typeof storeLng === "number" && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                          <MapPin className="w-3.5 h-3.5" />
                          Đã xác nhận vị trí
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: STORE PAYMENT METHODS */}
          {activeTab === "PAYMENT_METHODS" && (
            <div className="space-y-6 animate-in fade-in">
              <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-600" />
                    <span>Phương Thức Thanh Toán Cho Phép Mặc Định (Store Defaults)</span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-1">
                    Khách mua hàng sẽ được lựa chọn các phương thức này khi đặt hàng, trừ khi Offer có cấu hình tùy chỉnh riêng.
                  </p>
                </div>

                <div className="space-y-3 text-xs">
                  {/* 1. VietQR */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100">
                          Chuyển Khoản Ngân Hàng / VietQR Tự Động
                        </span>
                        <span className="px-2 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold">Khuyên dùng</span>
                      </div>
                      <p className="text-neutral-500 text-[11px]">
                        Hệ thống tự động sinh mã VietQR theo đúng số tiền đơn hàng và tài khoản nhận tiền mặc định.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={paymentSettings.enabled_methods.includes("VIETQR")}
                      onChange={() => togglePaymentMethod("VIETQR")}
                      className="w-4 h-4 text-blue-600 rounded mt-1 cursor-pointer"
                    />
                  </div>

                  {/* 2. COD */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                        Thanh Toán Khi Nhận Hàng (COD)
                      </span>
                      <p className="text-neutral-500 text-[11px]">
                        Khách hàng thanh toán tiền mặt cho nhân viên giao hàng sau khi nhận và kiểm tra hàng.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={paymentSettings.enabled_methods.includes("COD")}
                      onChange={() => togglePaymentMethod("COD")}
                      className="w-4 h-4 text-blue-600 rounded mt-1 cursor-pointer"
                    />
                  </div>

                  {/* 3. Pay at Store */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                      <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                        Thanh Toán Tại Cửa Hàng / Showroom
                      </span>
                      <p className="text-neutral-500 text-[11px]">
                        Chỉ áp dụng khi khách hàng chọn phương thức nhận hàng tại cửa hàng.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={paymentSettings.enabled_methods.includes("PAY_AT_STORE")}
                      onChange={() => togglePaymentMethod("PAY_AT_STORE")}
                      className="w-4 h-4 text-blue-600 rounded mt-1 cursor-pointer"
                    />
                  </div>

                  {/* 4. Deposit */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                          Đặt Cọc Trước (Deposit)
                        </span>
                        <p className="text-neutral-500 text-[11px]">
                          Yêu cầu khách thanh toán trước một phần giá trị đơn hàng, phần còn lại thanh toán khi giao hàng.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={paymentSettings.enabled_methods.includes("DEPOSIT")}
                        onChange={() => togglePaymentMethod("DEPOSIT")}
                        className="w-4 h-4 text-blue-600 rounded mt-1 cursor-pointer"
                      />
                    </div>

                    {paymentSettings.enabled_methods.includes("DEPOSIT") && (
                      <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-700/60 flex items-center gap-3">
                        <span className="text-neutral-600 dark:text-neutral-400">Tỷ lệ đặt cọc mặc định:</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="5"
                            max="90"
                            value={paymentSettings.method_configs.DEPOSIT?.deposit_percentage || 30}
                            onChange={(e) =>
                              setPaymentSettings({
                                ...paymentSettings,
                                method_configs: {
                                  ...paymentSettings.method_configs,
                                  DEPOSIT: {
                                    ...paymentSettings.method_configs.DEPOSIT,
                                    deposit_percentage: Number(e.target.value),
                                  },
                                },
                              })
                            }
                            className="w-20 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 text-xs font-bold text-center"
                          />
                          <span className="font-bold">%</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 5. Pay Later */}
                  <div className="p-4 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200/80 dark:border-neutral-700/60 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                          Thanh Toán Sau / Bán Chịu Công Nợ (Pay Later)
                        </span>
                        <p className="text-neutral-500 text-[11px]">
                          Cho phép khách hàng B2B / đối tác nhận hàng trước và thanh toán sau theo kỳ hạn thỏa thuận.
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked={paymentSettings.enabled_methods.includes("PAY_LATER")}
                        onChange={() => togglePaymentMethod("PAY_LATER")}
                        className="w-4 h-4 text-blue-600 rounded mt-1 cursor-pointer"
                      />
                    </div>

                    {paymentSettings.enabled_methods.includes("PAY_LATER") && (
                      <div className="pt-2 border-t border-neutral-200/60 dark:border-neutral-700/60 flex items-center gap-3">
                        <span className="text-neutral-600 dark:text-neutral-400">Kỳ hạn công nợ mặc định:</span>
                        <DarkSelect
                          value={paymentSettings.method_configs.PAY_LATER?.pay_later_terms || "NET_30"}
                          className="w-56"
                          options={[
                            { value: "NET_7", label: "NET 7 (Trong vòng 7 ngày)" },
                            { value: "NET_15", label: "NET 15 (Trong vòng 15 ngày)" },
                            { value: "NET_30", label: "NET 30 (Trong vòng 30 ngày)" },
                            { value: "NET_45", label: "NET 45 (Trong vòng 45 ngày)" },
                          ]}
                          onChange={(val) =>
                            setPaymentSettings({
                              ...paymentSettings,
                              method_configs: {
                                ...paymentSettings.method_configs,
                                PAY_LATER: {
                                  ...paymentSettings.method_configs.PAY_LATER,
                                  pay_later_terms: val as any,
                                },
                              },
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: ACTOR PAYMENT ACCOUNTS */}
          {activeTab === "PAYMENT_ACCOUNTS" && (
            <div className="space-y-6 animate-in fade-in">
              <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                      <Landmark className="w-4 h-4 text-purple-600" />
                      <span>Danh Sách Tài Khoản Ngân Hàng Nhận Tiền (Actor Accounts)</span>
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Các tài khoản thuộc quyền sở hữu của Doanh nghiệp / Người bán dùng để tạo mã VietQR tự động.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setAccountModalError(null);
                      setAccountFeedback(null);
                      setNewAccNumber("");
                      setNewAccName("");
                      setNewAccQrUrl("");
                      setNewAccIsDefault(false);
                      setShowAddAccountModal(true);
                    }}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 transition-all self-start sm:self-auto cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Thêm Tài Khoản Ngân Hàng</span>
                  </button>
                </div>

                {accountFeedback && (
                  <div
                    role="status"
                    className={`p-3 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
                      accountFeedback.type === "success"
                        ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/60 text-emerald-700 dark:text-emerald-300"
                        : "bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300"
                    }`}
                  >
                    {accountFeedback.type === "success" ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{accountFeedback.message}</span>
                  </div>
                )}

                {/* Accounts List */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {paymentAccounts.map((acc) => {
                    const isStoreDefault =
                      paymentSettings.default_payment_account_id === acc.id ||
                      (!paymentSettings.default_payment_account_id && acc.is_default);

                    return (
                      <div
                        key={acc.id}
                        className={`p-5 rounded-2xl border transition-all ${
                          isStoreDefault
                            ? "border-blue-500 bg-blue-50/50 dark:bg-blue-950/30 ring-2 ring-blue-500/20"
                            : "border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-bold text-sm text-neutral-900 dark:text-neutral-100">
                                {acc.bank_short_name}
                              </span>
                              {isStoreDefault && (
                                <span className="px-2 py-0.2 rounded-full bg-blue-600 text-white text-[10px] font-bold">
                                  Mặc định Store
                                </span>
                              )}
                              {acc.verification_status === "SUSPENDED" && (
                                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 text-[10px] font-bold">
                                  Đang tạm ngưng
                                </span>
                              )}
                              {acc.qr_image_url && (
                                <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 text-[10px] font-bold">
                                  Có QR cá nhân
                                </span>
                              )}
                            </div>
                            <p className="font-sans text-sm font-black tabular-nums text-neutral-800 dark:text-neutral-200 tracking-wide">
                              {acc.account_number}
                            </p>
                            <p className="text-xs font-bold text-neutral-600 dark:text-neutral-400">
                              {acc.account_name}
                            </p>
                            <p className="text-[11px] text-neutral-400">{acc.bank_name}</p>
                            {acc.qr_image_url && (
                              <img
                                src={acc.qr_image_url}
                                alt={`QR ${acc.bank_short_name}`}
                                className="mt-2 w-20 h-20 object-contain rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white p-1"
                              />
                            )}
                          </div>
                        </div>

                        <div className="mt-4 pt-3 border-t border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-3">
                            {!isStoreDefault && acc.verification_status !== "SUSPENDED" ? (
                              <button
                                type="button"
                                disabled={busyAccountId !== null || isSavingAccount}
                                onClick={async () => {
                                  if (busyAccountId || isSavingAccount) return;
                                  setBusyAccountId(acc.id);
                                  setSaveError(null);
                                  setAccountFeedback(null);
                                  try {
                                    await setDefaultPaymentAccount(acc.id);
                                    setPaymentSettings((prev) => ({
                                      ...prev,
                                      default_payment_account_id: acc.id,
                                    }));
                                    setAccountFeedback({
                                      type: "success",
                                      message: `Đã đặt ${acc.bank_short_name} • ${acc.account_number} làm tài khoản mặc định.`,
                                    });
                                  } catch (err) {
                                    const msg = err instanceof Error ? err.message : "Không thể đặt tài khoản mặc định.";
                                    setSaveError(msg);
                                    setAccountFeedback({ type: "error", message: msg });
                                  } finally {
                                    setBusyAccountId(null);
                                  }
                                }}
                                className="font-bold text-blue-600 hover:text-blue-700 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Đặt Làm Mặc Định
                              </button>
                            ) : (
                              <span className="text-neutral-400 text-[11px]">
                                {acc.verification_status === "SUSPENDED" ? "Không nhận đơn mới" : "Đang sử dụng nhận tiền"}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={busyAccountId !== null || isSavingAccount}
                              onClick={async () => {
                                if (busyAccountId || isSavingAccount) return;
                                setBusyAccountId(acc.id);
                                setSaveError(null);
                                setAccountFeedback(null);
                                try {
                                  const nextStatus = acc.verification_status === "SUSPENDED" ? "UNVERIFIED" : "SUSPENDED";
                                  await updatePaymentAccount(acc.id, {
                                    verification_status: nextStatus,
                                    ...(nextStatus === "SUSPENDED" ? { is_default: false } : {}),
                                  });
                                  setAccountFeedback({
                                    type: "success",
                                    message:
                                      nextStatus === "SUSPENDED"
                                        ? `Đã tạm ngưng tài khoản ${acc.bank_short_name} • ${acc.account_number}.`
                                        : `Đã kích hoạt lại tài khoản ${acc.bank_short_name} • ${acc.account_number}.`,
                                  });
                                } catch (err) {
                                  const msg = err instanceof Error ? err.message : "Không thể cập nhật trạng thái tài khoản.";
                                  setSaveError(msg);
                                  setAccountFeedback({ type: "error", message: msg });
                                } finally {
                                  setBusyAccountId(null);
                                }
                              }}
                              className={`text-[11px] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                                acc.verification_status === "SUSPENDED"
                                  ? "text-emerald-600 hover:text-emerald-700"
                                  : "text-amber-600 hover:text-amber-700"
                              }`}
                            >
                              {acc.verification_status === "SUSPENDED" ? "Kích hoạt lại" : "Tạm ngưng"}
                            </button>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyAccountId !== null || isSavingAccount}
                              onClick={() => handleOpenEditAccount(acc)}
                              className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-300 hover:text-blue-600 dark:hover:text-blue-400 text-xs font-bold px-2 py-1 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Sửa tài khoản này"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>

                            <button
                              type="button"
                              disabled={busyAccountId !== null || isSavingAccount}
                              onClick={async () => {
                                if (busyAccountId || isSavingAccount) return;
                                setBusyAccountId(acc.id);
                                setSaveError(null);
                                setAccountFeedback(null);
                                try {
                                  await deletePaymentAccount(acc.id);
                                  const remaining = paymentAccounts.filter((a) => a.id !== acc.id);
                                  setPaymentSettings((prev) => ({
                                    ...prev,
                                    default_payment_account_id: remaining.length > 0 ? (remaining.find((a) => a.is_default)?.id || remaining[0].id) : undefined,
                                  }));
                                  setAccountFeedback({
                                    type: "success",
                                    message: `Đã xóa tài khoản ${acc.bank_short_name} • ${acc.account_number}.`,
                                  });
                                } catch (err) {
                                  const msg = err instanceof Error ? err.message : "Không thể xóa tài khoản thanh toán.";
                                  setSaveError(msg);
                                  setAccountFeedback({ type: "error", message: msg });
                                } finally {
                                  setBusyAccountId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 text-red-500 hover:text-red-700 text-xs font-bold px-2 py-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Xóa tài khoản này"
                            >
                              <Trash2 className="w-4 h-4" />
                              {busyAccountId === acc.id && <span className="text-[11px]">Đang xóa...</span>}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: STORE FULFILLMENT & SHIPPING */}
          {activeTab === "FULFILLMENT" && (
            <div className="space-y-6 animate-in fade-in">
              <div className="p-6 rounded-3xl bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 shadow-xs space-y-5">
                <div>
                  <h3 className="text-sm font-bold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                    <Truck className="w-4 h-4 text-blue-600" />
                    <span>Phương Thức Vận Chuyển & Giao Hàng Mặc Định</span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-1">
                    Bật/tắt các phương thức giao hàng và cấu hình mức phí, hạn mức freeship trực tiếp bên dưới mỗi phương thức.
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  {/* 1. Fixed fee */}
                  <div
                    className={`p-4 rounded-2xl border transition-all space-y-3 ${
                      fulfillmentSettings.enable_fixed_fee !== false
                        ? "bg-white dark:bg-neutral-900 border-blue-500/80 ring-1 ring-blue-500/20 shadow-xs"
                        : "bg-neutral-50/70 dark:bg-neutral-800/40 border-neutral-200 dark:border-neutral-700/80 opacity-80"
                    }`}
                  >
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <label className="flex items-start gap-3 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={fulfillmentSettings.enable_fixed_fee !== false}
                          onChange={(e) =>
                            setFulfillmentSettings({
                              ...fulfillmentSettings,
                              enable_fixed_fee: e.target.checked,
                            })
                          }
                          className="w-4 h-4 text-blue-600 rounded mt-0.5"
                        />
                        <div className="space-y-0.5">
                          <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                            Giao Hàng Tiêu Chuẩn / Đồng Giá Trong Khu Vực
                          </span>
                          <span className="text-neutral-500 text-[11px]">
                            Áp dụng mức phí cố định cho khách mua trong phạm vi giao hàng của cửa hàng
                          </span>
                        </div>
                      </label>
                    </div>

                    {fulfillmentSettings.enable_fixed_fee !== false && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 pt-2 border-t border-neutral-100 dark:border-neutral-800">
                        <div>
                          <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                            Phí giao hàng (VND)
                          </label>
                          <input
                            type="number"
                            step="1000"
                            min="0"
                            value={fulfillmentSettings.fixed_fee}
                            onChange={(e) => {
                              setIsDirty(true);
                              setSavedSuccess(false);
                              setFulfillmentSettings({
                                ...fulfillmentSettings,
                                fixed_fee: Number(e.target.value),
                              });
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                            Miễn phí giao hàng từ (VND)
                          </label>
                          <input
                            type="number"
                            step="10000"
                            min="0"
                            value={fulfillmentSettings.free_shipping_threshold || 0}
                            onChange={(e) => {
                              const raw = Number(e.target.value);
                              const nextVal = Number.isFinite(raw) && raw > 0 ? raw : 0;
                              setIsDirty(true);
                              setSavedSuccess(false);
                              setFulfillmentSettings({
                                ...fulfillmentSettings,
                                free_shipping_threshold: nextVal,
                                enable_free_threshold: nextVal > 0,
                                fee_rule_type: nextVal > 0 ? "FREE_THRESHOLD" : "FIXED",
                              });
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-neutral-600 dark:text-neutral-400 mb-1">
                            Bán kính phục vụ tối đa (km)
                          </label>
                          <input
                            type="number"
                            min="0"
                            value={fulfillmentSettings.fixed_fee_distance_km || 15}
                            onChange={(e) => {
                              setIsDirty(true);
                              setSavedSuccess(false);
                              setFulfillmentSettings({
                                ...fulfillmentSettings,
                                fixed_fee_distance_km: Number(e.target.value),
                              });
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-mono font-bold"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. Pickup at store */}
                  <div
                    className={`p-4 rounded-2xl border transition-all space-y-3 ${
                      fulfillmentSettings.enabled_methods.includes("STORE_PICKUP")
                        ? "bg-white dark:bg-neutral-900 border-blue-500/80 ring-1 ring-blue-500/20 shadow-xs"
                        : "bg-neutral-50/70 dark:bg-neutral-800/40 border-neutral-200 dark:border-neutral-700/80 opacity-80"
                    }`}
                  >
                    <label className="flex items-start gap-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={fulfillmentSettings.enabled_methods.includes("STORE_PICKUP")}
                        onChange={() => toggleFulfillmentMethod("STORE_PICKUP")}
                        className="w-4 h-4 text-blue-600 rounded mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                          Nhận Hàng Trực Tiếp Tại Cửa Hàng / Kho Bãi (Pickup)
                        </span>
                        <span className="text-neutral-500 text-[11px]">
                          Khách đến lấy hàng trực tiếp tại địa chỉ cửa hàng (Miễn phí 100%)
                        </span>
                      </div>
                    </label>
                  </div>

                  {/* 3. Quote later */}
                  <div
                    className={`p-4 rounded-2xl border transition-all space-y-3 ${
                      fulfillmentSettings.enabled_methods.includes("SHIPPING_QUOTE_LATER")
                        ? "bg-white dark:bg-neutral-900 border-blue-500/80 ring-1 ring-blue-500/20 shadow-xs"
                        : "bg-neutral-50/70 dark:bg-neutral-800/40 border-neutral-200 dark:border-neutral-700/80 opacity-80"
                    }`}
                  >
                    <label className="flex items-start gap-3 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={fulfillmentSettings.enabled_methods.includes("SHIPPING_QUOTE_LATER")}
                        onChange={() => toggleFulfillmentMethod("SHIPPING_QUOTE_LATER")}
                        className="w-4 h-4 text-blue-600 rounded mt-0.5"
                      />
                      <div className="space-y-0.5">
                        <span className="font-bold text-neutral-900 dark:text-neutral-100 block">
                          Báo Phí Giao Hàng Sau (Quote Later)
                        </span>
                        <span className="text-neutral-500 text-[11px]">
                          Dành cho hàng cồng kềnh, máy móc hoặc đơn hàng số lượng lớn (Người bán sẽ liên hệ báo cước vận chuyển thực tế trước khi giao)
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: POLICIES & PUBLIC DISPLAY */}
          {activeTab === "POLICIES" && (
            <div className="space-y-6 animate-in fade-in">
              <div className="p-6 rounded-3xl bg-linear-to-r from-blue-50 via-indigo-50 to-purple-50 dark:from-blue-950/40 dark:to-indigo-950/30 border border-blue-200/80 dark:border-blue-900/50 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-blue-600 text-white flex items-center justify-center font-bold shadow-md">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-black text-sm text-neutral-900 dark:text-neutral-100">
                      Cấu Hình Chi Tiết Chính Sách & Cờ Hiển Thị Công Khai
                    </h3>
                    <p className="text-xs text-neutral-500">
                      Quản lý 11 cờ bảo mật (Privacy Whitelist) và văn bản cam kết dịch vụ cho Buyer.
                    </p>
                  </div>
                </div>

                <Link
                  href="/store/public-settings"
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-[#00A88F] hover:bg-[#007C73] text-white font-bold text-xs shadow-md transition-all cursor-pointer"
                >
                  <span>Mở Trình Quản Lý Hiển Thị Công Khai</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            </div>
          )}

          {/* Submit Bar with Instant Feedback */}
          <div className="pt-2 flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <button
              type="submit"
              disabled={isSaving}
              className={`w-full sm:w-auto px-8 py-3.5 rounded-2xl text-white font-black text-xs shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                savedSuccess
                  ? "bg-emerald-600 shadow-emerald-600/30 scale-[1.02]"
                  : "bg-[#00A88F] hover:bg-[#007C73] shadow-[#00A88F]/30 active:scale-95"
              }`}
            >
              {savedSuccess ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              <span>{isSaving ? "ĐANG LƯU..." : savedSuccess ? "✓ ĐÃ LƯU THÀNH CÔNG!" : "LƯU CẤU HÌNH CỬA HÀNG"}</span>
            </button>

            {saveError && (
              <div role="alert" className="text-xs font-bold text-red-600 dark:text-red-400">
                Lỗi: {saveError}
              </div>
            )}

            {savedSuccess && (
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 animate-in fade-in">
                <CheckCircle2 className="w-4 h-4" />
                <span>Thiết lập đã được lưu và đồng bộ lên toàn hệ thống.</span>
              </span>
            )}
          </div>
        </fieldset>
        </form>

      {/* Modal: Add Payment Account */}
      {showAddAccountModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-neutral-900 rounded-3xl p-6 max-w-md w-full max-h-[90vh] overflow-y-auto border border-neutral-200 dark:border-neutral-800 shadow-2xl space-y-4">
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-blue-600" />
              <span>Thêm Tài Khoản Ngân Hàng VietQR</span>
            </h3>

            <form onSubmit={handleCreateAccount} noValidate className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Chọn Ngân Hàng *
                </label>
                <DarkSelect
                  value={newAccBankBin}
                  disabled={isSavingAccount}
                  options={BANK_OPTIONS.map((bank) => ({ value: bank.bin, label: bank.label }))}
                  onChange={(bin) => {
                    setAccountModalError(null);
                    setNewAccBankBin(bin);
                    const bank = BANK_OPTIONS.find((item) => item.bin === bin);
                    if (bank) {
                      setNewAccBankName(bank.name);
                      setNewAccShortName(bank.shortName);
                    }
                  }}
                />
              </div>

              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Số Tài Khoản Ngân Hàng *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="VD: 0123456789"
                  disabled={isSavingAccount}
                  value={newAccNumber}
                  onChange={(e) => {
                    setAccountModalError(null);
                    setNewAccNumber(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-sans font-bold tabular-nums text-xs disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Tên Chủ Tài Khoản (Không Dấu) *
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="VD: NGUYEN VAN A"
                  disabled={isSavingAccount}
                  value={newAccName}
                  onChange={(e) => {
                    setAccountModalError(null);
                    setNewAccName(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-sans font-bold text-xs uppercase disabled:opacity-60"
                />
              </div>

              {/* Live Preview VietQR */}
              <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80">
                <div className="flex items-center gap-3.5">
                  <div className="w-28 h-28 rounded-xl bg-white p-1.5 border border-neutral-200 shadow-xs flex items-center justify-center shrink-0">
                    {newAccNumber.replace(/\s+/g, "").length >= 4 ? (
                      <img
                        src={`https://img.vietqr.io/image/${newAccBankBin}-${encodeURIComponent(newAccNumber.replace(/\s+/g, ""))}-compact2.png?accountName=${encodeURIComponent(newAccName.trim().toUpperCase())}`}
                        alt="Xem trước mã VietQR"
                        className="w-full h-full object-contain rounded-lg"
                      />
                    ) : (
                      <div className="text-center text-neutral-400 px-1.5 text-[10px] leading-snug">
                        <QrCode className="w-7 h-7 mx-auto mb-1 opacity-40" />
                        <span>Nhập STK để xem trước VietQR</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <p className="font-bold text-neutral-800 dark:text-neutral-100 text-xs">
                      Xem trước mã VietQR tự động
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Quét thử bằng app ngân hàng để kiểm tra đúng tên &amp; số tài khoản trước khi lưu.
                    </p>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  disabled={isSavingAccount}
                  checked={newAccIsDefault}
                  onChange={(e) => setNewAccIsDefault(e.target.checked)}
                  className="rounded text-blue-600 w-4 h-4"
                />
                <span className="font-bold text-neutral-800 dark:text-neutral-200 text-xs">
                  Đặt làm tài khoản nhận tiền mặc định cho Store
                </span>
              </label>

              {accountModalError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-bold flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{accountModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  disabled={isSavingAccount}
                  onClick={() => {
                    setAccountModalError(null);
                    setShowAddAccountModal(false);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-60"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  disabled={isSavingAccount}
                  className="px-5 py-2 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {isSavingAccount ? "Đang lưu..." : "Lưu Tài Khoản"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Edit Payment Account */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white dark:bg-neutral-900 rounded-3xl p-6 max-w-md w-full border border-neutral-200 dark:border-neutral-800 shadow-2xl space-y-4">
            <h3 className="text-base font-black text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-blue-600" />
              <span>Chỉnh Sửa Tài Khoản Ngân Hàng VietQR</span>
            </h3>

            <form onSubmit={handleUpdateAccount} noValidate className="space-y-4 text-xs">
              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Chọn Ngân Hàng *
                </label>
                <DarkSelect
                  value={editAccBankBin}
                  disabled={isSavingAccount}
                  options={[
                    ...BANK_OPTIONS.map((bank) => ({ value: bank.bin, label: bank.label })),
                    ...(!BANK_OPTIONS.some((bank) => bank.bin === editAccBankBin)
                      ? [{ value: editAccBankBin, label: editAccShortName || editAccBankName || editAccBankBin }]
                      : []),
                  ]}
                  onChange={(bin) => {
                    setAccountModalError(null);
                    setEditAccBankBin(bin);
                    const bank = BANK_OPTIONS.find((item) => item.bin === bin);
                    if (bank) {
                      setEditAccBankName(bank.name);
                      setEditAccShortName(bank.shortName);
                    }
                  }}
                />
              </div>

              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Số Tài Khoản Ngân Hàng *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="VD: 0123456789"
                  disabled={isSavingAccount}
                  value={editAccNumber}
                  onChange={(e) => {
                    setAccountModalError(null);
                    setEditAccNumber(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-sans font-bold tabular-nums text-xs disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block font-bold text-neutral-700 dark:text-neutral-300 mb-1">
                  Tên Chủ Tài Khoản (Không Dấu) *
                </label>
                <input
                  type="text"
                  autoComplete="off"
                  placeholder="VD: NGUYEN VAN A"
                  disabled={isSavingAccount}
                  value={editAccName}
                  onChange={(e) => {
                    setAccountModalError(null);
                    setEditAccName(e.target.value);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-800 font-sans font-bold text-xs uppercase disabled:opacity-60"
                />
              </div>

              {/* Live Preview VietQR */}
              <div className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-neutral-800/60 border border-neutral-200 dark:border-neutral-700/80">
                <div className="flex items-center gap-3.5">
                  <div className="w-28 h-28 rounded-xl bg-white p-1.5 border border-neutral-200 shadow-xs flex items-center justify-center shrink-0">
                    {editAccNumber.replace(/\s+/g, "").length >= 4 ? (
                      <img
                        src={`https://img.vietqr.io/image/${editAccBankBin}-${encodeURIComponent(editAccNumber.replace(/\s+/g, ""))}-compact2.png?accountName=${encodeURIComponent(editAccName.trim().toUpperCase())}`}
                        alt="Xem trước mã VietQR"
                        className="w-full h-full object-contain rounded-lg"
                      />
                    ) : (
                      <div className="text-center text-neutral-400 px-1.5 text-[10px] leading-snug">
                        <QrCode className="w-7 h-7 mx-auto mb-1 opacity-40" />
                        <span>Nhập STK để xem trước VietQR</span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <p className="font-bold text-neutral-800 dark:text-neutral-100 text-xs">
                      Xem trước mã VietQR tự động
                    </p>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Quét thử bằng app ngân hàng để kiểm tra đúng tên &amp; số tài khoản trước khi lưu.
                    </p>
                  </div>
                </div>
              </div>

              <label className="flex items-center gap-2 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  disabled={isSavingAccount}
                  checked={editAccIsDefault}
                  onChange={(e) => setEditAccIsDefault(e.target.checked)}
                  className="rounded text-blue-600 w-4 h-4"
                />
                <span className="font-bold text-neutral-800 dark:text-neutral-200 text-xs">
                  Đặt làm tài khoản nhận tiền mặc định cho Store
                </span>
              </label>

              {accountModalError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-xs font-bold flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{accountModalError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-neutral-100 dark:border-neutral-800">
                <button
                  type="button"
                  disabled={isSavingAccount}
                  onClick={() => {
                    setAccountModalError(null);
                    setEditingAccount(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-neutral-600 hover:bg-neutral-100 dark:hover:bg-neutral-800 disabled:opacity-60"
                >
                  Hủy Bỏ
                </button>
                <button
                  type="submit"
                  disabled={isSavingAccount}
                  className="px-5 py-2 rounded-xl bg-[#00A88F] hover:bg-[#007C73] text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {isSavingAccount ? "Đang lưu..." : "Lưu Thay Đổi"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR Modal */}
      <QRModal isOpen={showQR} onClose={() => setShowQR(false)} url={storeUrl} title={store.store_name} />

      {accountFeedback && (
        <div
          className={`fixed bottom-5 right-5 z-50 max-w-sm p-3.5 rounded-2xl border shadow-xl text-xs font-bold flex items-center gap-2.5 animate-in fade-in ${
            accountFeedback.type === "success"
              ? "bg-emerald-600 border-emerald-500 text-white"
              : "bg-red-600 border-red-500 text-white"
          }`}
        >
          {accountFeedback.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span className="flex-1">{accountFeedback.message}</span>
          <button
            type="button"
            onClick={() => setAccountFeedback(null)}
            className="text-white/80 hover:text-white text-[11px] font-black px-1 cursor-pointer"
            aria-label="Đóng thông báo"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}
