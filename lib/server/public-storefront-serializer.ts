import type {
  ActorPaymentAccount,
  Offer,
  Product,
  Store,
} from "@/types";

const SENSITIVE_ATTR_KEY_RE =
  /(cost|margin|profit|supplier|warehouse|on_hand|reserved|stock|actor|user_id|organization|owner|internal|secret|private|token|bank|phone|email|address)/i;

function pickDefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as Partial<T>;
}

function isPrimitive(val: unknown): val is string | number | boolean {
  return typeof val === "string" || typeof val === "number" || typeof val === "boolean";
}

function resolveAllowBankDisplay(store: Store | null | undefined): boolean {
  if (!store) return true;
  const rawPaySettings = store.payment_settings as Record<string, unknown> | undefined;
  const rawAdvPay = store.advanced_payment_settings as Record<string, unknown> | undefined;
  return Boolean(
    rawAdvPay?.allow_vietqr ??
      (Array.isArray(rawAdvPay?.enabled_methods) ? rawAdvPay.enabled_methods.includes("VIETQR") : undefined) ??
      rawPaySettings?.enable_bank_transfer ??
      true
  );
}

export function sanitizePublicAttributes(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_ATTR_KEY_RE.test(k)) continue;
    if (isPrimitive(v)) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      const prims = v.filter(isPrimitive);
      if (prims.length > 0 || v.length === 0) {
        out[k] = prims;
      }
    }
  }
  return out;
}

export function sanitizePublicAttachments(raw: unknown) {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    .map((item) =>
      pickDefined({
        id: item.id,
        name: item.name,
        file_url: item.file_url,
        file_type: item.file_type,
        file_size: item.file_size,
      })
    );
}

export function sanitizePublicPaymentOverride(
  raw: unknown,
  allowBankDisplay = true,
  allowedAccountIds?: ReadonlySet<string>
) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const po = raw as Record<string, unknown>;
  const rawAccId = typeof po.custom_payment_account_id === "string" ? po.custom_payment_account_id : undefined;
  const safeAccId =
    rawAccId && allowBankDisplay && (!allowedAccountIds || allowedAccountIds.has(rawAccId)) ? rawAccId : undefined;
  return pickDefined({
    mode: po.mode,
    enabled_methods: po.enabled_methods,
    custom_payment_account_id: safeAccId,
    deposit_type: po.deposit_type,
    deposit_percentage: po.deposit_percentage,
    deposit_fixed_amount: po.deposit_fixed_amount,
    pay_later_terms: po.pay_later_terms,
    pay_later_days: po.pay_later_days,
    pay_later_due_date_basis: po.pay_later_due_date_basis,
  });
}

export function sanitizePublicFulfillmentOverride(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const fo = raw as Record<string, unknown>;
  const zoneOverrides = Array.isArray(fo.zone_overrides)
    ? fo.zone_overrides
        .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === "object" && !Array.isArray(z)))
        .map((z) => pickDefined({ zone_id: z.zone_id, fee: z.fee }))
    : undefined;
  return pickDefined({
    mode: fo.mode,
    enabled_methods: fo.enabled_methods,
    default_method: fo.default_method,
    fee_rule_type: fo.fee_rule_type,
    fixed_fee: fo.fixed_fee,
    fixed_fee_distance_km: fo.fixed_fee_distance_km,
    free_shipping_threshold: fo.free_shipping_threshold,
    free_distance_km: fo.free_distance_km,
    enable_fixed_fee: fo.enable_fixed_fee,
    enable_free_threshold: fo.enable_free_threshold,
    enable_free_distance: fo.enable_free_distance,
    enable_pickup: fo.enable_pickup,
    enable_quote_later: fo.enable_quote_later,
    zone_overrides: zoneOverrides,
    pickup_instructions_override: fo.pickup_instructions_override,
  });
}

function sanitizePublicZones(raw: unknown) {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((z): z is Record<string, unknown> => Boolean(z && typeof z === "object" && !Array.isArray(z)))
    .map((z) =>
      pickDefined({
        id: z.id,
        name: z.name,
        provinces: Array.isArray(z.provinces) ? z.provinces.filter((p): p is string => typeof p === "string") : undefined,
        shipping_fee: z.shipping_fee,
        fee: z.fee,
        free_shipping_threshold: z.free_shipping_threshold,
        estimated_days: z.estimated_days,
        is_active: z.is_active,
      })
    );
}

export function sanitizePublicVariant(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const v = raw as Record<string, unknown>;
  return pickDefined({
    id: v.id,
    product_variant_id: v.product_variant_id,
    name: v.name,
    price: v.price,
    compare_at_price: v.compare_at_price,
    sku: v.sku,
    attributes: sanitizePublicAttributes(v.attributes),
    available_quantity: v.available_quantity,
    availability_status: v.availability_status,
    is_available: v.is_available,
    inventory_tracking: v.inventory_tracking,
  });
}

export function sanitizePublicProduct(raw: Product | Record<string, unknown>) {
  const p = raw as Record<string, unknown>;
  return pickDefined({
    id: p.id,
    name: p.name,
    sku: p.sku,
    price: p.price,
    compare_at_price: p.compare_at_price,
    unit: p.unit,
    category: p.category,
    description: p.description,
    image_url: p.image_url,
    gallery: p.gallery,
    attachments: sanitizePublicAttachments(p.attachments),
    attributes: sanitizePublicAttributes(p.attributes),
    product_status: p.product_status,
    inventory_tracking: p.inventory_tracking,
    availability_status: p.availability_status,
    available_quantity: p.available_quantity,
    is_available: p.is_available,
    variants: Array.isArray(p.variants) ? p.variants.map(sanitizePublicVariant) : undefined,
  });
}

export function sanitizePublicOfferItem(raw: unknown) {
  if (!raw || typeof raw !== "object") return raw;
  const it = raw as Record<string, unknown>;
  return pickDefined({
    id: it.id,
    product_id: it.product_id,
    name: it.name,
    price: it.price,
    compare_at_price: it.compare_at_price,
    unit: it.unit,
    description: it.description,
    image_url: it.image_url,
    gallery: it.gallery,
    attachments: sanitizePublicAttachments(it.attachments),
    offer_type: it.offer_type,
    bundle_quantity: it.bundle_quantity,
    category: it.category,
    product_status: it.product_status,
    availability_status: it.availability_status,
    available_quantity: it.available_quantity,
    inventory_tracking: it.inventory_tracking,
    is_available: it.is_available,
    variants: Array.isArray(it.variants) ? it.variants.map(sanitizePublicVariant) : undefined,
  });
}

export function sanitizePublicOffer(
  raw: Offer | Record<string, unknown>,
  store?: Store | null,
  allowedAccountIds?: ReadonlySet<string>
) {
  const o = raw as Record<string, unknown>;
  const allowBankDisplay = resolveAllowBankDisplay(store);
  return pickDefined({
    id: o.id,
    store_id: o.store_id,
    store_slug: o.store_slug,
    product_id: o.product_id,
    offer_type: o.offer_type,
    offer_structure: o.offer_structure,
    name: o.name,
    slug: o.slug,
    short_description: o.short_description,
    description: o.description,
    price: o.price,
    compare_at_price: o.compare_at_price,
    status: o.status,
    visibility: o.visibility,
    expires_at: o.expires_at,
    availability_status: o.availability_status,
    available_quantity: o.available_quantity,
    is_available: o.is_available,
    out_of_stock_visibility: o.out_of_stock_visibility,
    category_id: o.category_id,
    collection_id: o.collection_id,
    image_url: o.image_url,
    gallery: o.gallery,
    attachments: sanitizePublicAttachments(o.attachments),
    inventory_tracking: o.inventory_tracking,
    attributes: sanitizePublicAttributes(o.attributes),
    service_duration_minutes: o.service_duration_minutes,
    service_unit: o.service_unit,
    variants: Array.isArray(o.variants) ? o.variants.map(sanitizePublicVariant) : undefined,
    items: Array.isArray(o.items) ? o.items.map(sanitizePublicOfferItem) : undefined,
    is_combo: o.is_combo,
    combo_original_total: o.combo_original_total,
    combo_discount_percent: o.combo_discount_percent,
    combo_discount_mode: o.combo_discount_mode,
    fulfillment_override: sanitizePublicFulfillmentOverride(o.fulfillment_override),
    payment_override: sanitizePublicPaymentOverride(o.payment_override, allowBankDisplay, allowedAccountIds),
  });
}

function sanitizeMethodConfigMap(raw: unknown) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const m = v as Record<string, unknown>;
      out[k] = pickDefined({
        id: m.id,
        method_type: m.method_type,
        name: m.name,
        is_enabled: m.is_enabled,
        enabled: m.enabled,
        display_order: m.display_order,
        label: m.label,
        description: m.description,
        fee: m.fee,
        min_amount: m.min_amount,
        max_amount: m.max_amount,
        deposit_percentage: m.deposit_percentage,
        deposit_fixed_amount: m.deposit_fixed_amount,
        pay_later_terms: m.pay_later_terms,
        pay_later_days: m.pay_later_days,
        custom_instructions: m.custom_instructions,
      });
    }
  }
  return out;
}

export function sanitizePublicStore(
  rawStore: Store,
  contact: {
    phone?: string;
    email?: string;
    address?: string;
  }
) {
  const ps = rawStore.payment_settings as Record<string, unknown> | undefined;
  const aps = rawStore.advanced_payment_settings as Record<string, unknown> | undefined;
  const allowBankDisplay = resolveAllowBankDisplay(rawStore);

  const publicPaymentSettings = ps
    ? pickDefined({
        enable_cod: ps.enable_cod,
        enable_bank_transfer: ps.enable_bank_transfer,
        ...(allowBankDisplay
          ? {
              bank_name: ps.bank_name,
              bank_bin: ps.bank_bin,
              bank_account_no: ps.bank_account_no,
              bank_account_name: ps.bank_account_name,
            }
          : {}),
      })
    : undefined;

  const publicAdvPaymentSettings = aps
    ? pickDefined({
        enabled_methods: aps.enabled_methods,
        methods: sanitizeMethodConfigMap(aps.methods),
        method_configs: sanitizeMethodConfigMap(aps.method_configs),
        allow_cod: aps.allow_cod,
        allow_vietqr: aps.allow_vietqr,
        allow_bank_transfer: aps.allow_bank_transfer,
        allow_pay_at_store: aps.allow_pay_at_store,
        allow_deposit: aps.allow_deposit,
        allow_pay_later: aps.allow_pay_later,
        default_deposit_percentage: aps.default_deposit_percentage,
        ...(allowBankDisplay
          ? {
              default_payment_account_id: aps.default_payment_account_id,
              vietqr_note_prefix: aps.vietqr_note_prefix,
            }
          : {}),
      })
    : undefined;

  const pubRaw = rawStore.public_settings as Record<string, unknown> | undefined;
  const publicSettings = pubRaw
    ? pickDefined({
        show_logo: pubRaw.show_logo,
        show_description: pubRaw.show_description,
        show_region: pubRaw.show_region,
        show_full_address: pubRaw.show_full_address,
        show_business_phone: pubRaw.show_business_phone,
        show_business_email: pubRaw.show_business_email,
        show_website: pubRaw.show_website,
        show_products: pubRaw.show_products,
        show_services: pubRaw.show_services,
        show_active_offers: pubRaw.show_active_offers,
        show_policies: pubRaw.show_policies,
        show_reputation: pubRaw.show_reputation,
        show_zalo: pubRaw.show_zalo,
        show_facebook: pubRaw.show_facebook,
        show_instagram: pubRaw.show_instagram,
        show_tiktok: pubRaw.show_tiktok,
        show_operating_hours: pubRaw.show_operating_hours,
        operating_hours: pubRaw.operating_hours,
        tagline: pubRaw.tagline,
        banner_text: pubRaw.banner_text,
        announcement_text: pubRaw.announcement_text,
        custom_cta_text: pubRaw.custom_cta_text,
        zalo_url: pubRaw.zalo_url,
        facebook_url: pubRaw.facebook_url,
        instagram_url: pubRaw.instagram_url,
        tiktok_url: pubRaw.tiktok_url,
        public_contact_phone:
          pubRaw.show_business_phone !== false && Boolean(contact.phone) ? pubRaw.public_contact_phone : undefined,
        public_business_email:
          pubRaw.show_business_email !== false && Boolean(contact.email) ? pubRaw.public_business_email : undefined,
        website_url: pubRaw.show_website !== false ? pubRaw.website_url : undefined,
      })
    : undefined;

  const polRaw = rawStore.policy_settings as Record<string, unknown> | undefined;
  const policySettings = polRaw
    ? pickDefined({
        shipping_policy: polRaw.shipping_policy,
        return_policy: polRaw.return_policy,
        warranty_policy: polRaw.warranty_policy,
        payment_terms: polRaw.payment_terms,
        processing_time: polRaw.processing_time,
        service_area: polRaw.service_area,
        privacy_policy: polRaw.privacy_policy,
        terms_of_service: polRaw.terms_of_service,
        cancellation_policy: polRaw.cancellation_policy,
        refund_policy: polRaw.refund_policy,
        payment_policy: polRaw.payment_policy,
        support_hours: polRaw.support_hours,
        custom_policies: Array.isArray(polRaw.custom_policies)
          ? polRaw.custom_policies
              .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object" && !Array.isArray(c)))
              .map((c) => pickDefined({ title: c.title, content: c.content }))
          : undefined,
      })
    : undefined;

  const shipRaw = rawStore.shipping_settings as Record<string, unknown> | undefined;
  const shippingPickupOn = Boolean(shipRaw?.enable_store_pickup ?? shipRaw?.enable_pickup);
  const shippingSettings = shipRaw
    ? pickDefined({
        shipping_enabled: shipRaw.shipping_enabled,
        default_fixed_fee: shipRaw.default_fixed_fee,
        enable_delivery: shipRaw.enable_delivery,
        enable_store_pickup: shipRaw.enable_store_pickup,
        enable_pickup: shipRaw.enable_pickup,
        enable_quote_later: shipRaw.enable_quote_later,
        default_fee: shipRaw.default_fee,
        free_shipping_threshold: shipRaw.free_shipping_threshold,
        estimated_delivery_text: shipRaw.estimated_delivery_text,
        shipping_note: shipRaw.shipping_note,
        zones: sanitizePublicZones(shipRaw.zones),
        ...(shippingPickupOn
          ? {
              pickup_address: shipRaw.pickup_address,
              pickup_instructions: shipRaw.pickup_instructions,
            }
          : {}),
      })
    : undefined;

  const sanitizeFulfillmentBlock = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
    const f = raw as Record<string, unknown>;
    const pickupOn = Boolean(f.enable_pickup);
    const pickupCfg =
      pickupOn && f.pickup_config && typeof f.pickup_config === "object" && !Array.isArray(f.pickup_config)
        ? pickDefined({
            store_name: (f.pickup_config as Record<string, unknown>).store_name,
            address: (f.pickup_config as Record<string, unknown>).address,
            business_hours: (f.pickup_config as Record<string, unknown>).business_hours,
            instructions: (f.pickup_config as Record<string, unknown>).instructions,
            hours: (f.pickup_config as Record<string, unknown>).hours,
            note: (f.pickup_config as Record<string, unknown>).note,
          })
        : undefined;
    return pickDefined({
      mode: f.mode,
      enabled_methods: f.enabled_methods,
      default_method: f.default_method,
      fee_rule_type: f.fee_rule_type,
      fixed_fee: f.fixed_fee,
      fixed_fee_distance_km: f.fixed_fee_distance_km,
      free_shipping_threshold: f.free_shipping_threshold,
      free_distance_km: f.free_distance_km,
      enable_fixed_fee: f.enable_fixed_fee,
      enable_free_threshold: f.enable_free_threshold,
      enable_free_distance: f.enable_free_distance,
      enable_pickup: f.enable_pickup,
      enable_quote_later: f.enable_quote_later,
      zones: sanitizePublicZones(f.zones),
      ...(pickupOn
        ? {
            pickup_address: f.pickup_address,
            pickup_instructions: f.pickup_instructions,
            pickup_config: pickupCfg,
          }
        : {}),
    });
  };

  const custRaw = rawStore.customization as Record<string, unknown> | undefined;
  const custVis =
    custRaw?.visible_sections && typeof custRaw.visible_sections === "object" && !Array.isArray(custRaw.visible_sections)
      ? pickDefined({
          hero: (custRaw.visible_sections as Record<string, unknown>).hero,
          trust_bar: (custRaw.visible_sections as Record<string, unknown>).trust_bar,
          categories: (custRaw.visible_sections as Record<string, unknown>).categories,
          featured_offers: (custRaw.visible_sections as Record<string, unknown>).featured_offers,
          products: (custRaw.visible_sections as Record<string, unknown>).products,
          services: (custRaw.visible_sections as Record<string, unknown>).services,
          about: (custRaw.visible_sections as Record<string, unknown>).about,
          reviews: (custRaw.visible_sections as Record<string, unknown>).reviews,
          policies: (custRaw.visible_sections as Record<string, unknown>).policies,
          contact: (custRaw.visible_sections as Record<string, unknown>).contact,
        })
      : undefined;
  const customization = custRaw
    ? pickDefined({
        brand_color: custRaw.brand_color,
        accent_color: custRaw.accent_color,
        primary_cta_text: custRaw.primary_cta_text,
        secondary_cta_text: custRaw.secondary_cta_text,
        hero_title: custRaw.hero_title,
        hero_subtitle: custRaw.hero_subtitle,
        hero_banner_url: custRaw.hero_banner_url,
        cover_position:
          custRaw.cover_position && typeof custRaw.cover_position === "object" && !Array.isArray(custRaw.cover_position)
            ? pickDefined({
                x: (custRaw.cover_position as Record<string, unknown>).x,
                y: (custRaw.cover_position as Record<string, unknown>).y,
                zoom: (custRaw.cover_position as Record<string, unknown>).zoom,
              })
            : undefined,
        visible_sections: custVis,
        theme_id: custRaw.theme_id,
        primary_color: custRaw.primary_color,
        secondary_color: custRaw.secondary_color,
        font_family: custRaw.font_family,
        layout: custRaw.layout,
        hero_image_url: custRaw.hero_image_url,
        show_categories: custRaw.show_categories,
        show_search: custRaw.show_search,
        show_reviews: custRaw.show_reviews,
        show_trust_badges: custRaw.show_trust_badges,
        banner_url: custRaw.banner_url,
        announcement_bar: custRaw.announcement_bar,
        footer_text: custRaw.footer_text,
      })
    : undefined;

  return pickDefined({
    id: rawStore.id,
    slug: rawStore.slug,
    store_name: rawStore.store_name,
    description: rawStore.description,
    logo_url: rawStore.logo_url,
    cover_image_url: rawStore.cover_image_url,
    customization,
    active_template_id: rawStore.active_template_id,
    is_active: rawStore.is_active,
    verification_status: rawStore.verification_status,
    public_settings: publicSettings,
    policy_settings: policySettings,
    shipping_settings: shippingSettings,
    fulfillment_settings: sanitizeFulfillmentBlock(rawStore.fulfillment_settings),
    advanced_fulfillment_settings: sanitizeFulfillmentBlock(rawStore.advanced_fulfillment_settings),
    payment_settings: publicPaymentSettings,
    advanced_payment_settings: publicAdvPaymentSettings,
    phone: contact.phone,
    email: contact.email,
    address: contact.address,
  });
}

export function sanitizePublicPaymentAccounts(
  accounts: readonly ActorPaymentAccount[],
  store: Store | null | undefined
) {
  const allowBankDisplay = resolveAllowBankDisplay(store);
  if (!allowBankDisplay) return [];
  const allowedActors = new Set(
    [store?.owner_actor_id, store?.id, store?.organization_id].filter((x): x is string => Boolean(x))
  );
  return accounts
    .filter((pa) => pa.verification_status !== "SUSPENDED" && (allowedActors.size === 0 || allowedActors.has(pa.actor_id)))
    .map((pa) =>
      pickDefined({
        id: pa.id,
        bank_bin: pa.bank_bin,
        bank_name: pa.bank_name,
        bank_short_name: pa.bank_short_name,
        account_number: pa.account_number,
        account_name: pa.account_name,
        qr_template: pa.qr_template,
        is_default: pa.is_default,
      })
    );
}

export function sanitizePublicSellerProfile(
  profile: Record<string, unknown> | null | undefined,
  actorDisplayName?: string,
  isVerified?: boolean
) {
  if (!profile && !actorDisplayName) return null;
  return pickDefined({
    display_name: profile?.display_name ?? actorDisplayName,
    avatar_url: profile?.avatar_url,
    bio: profile?.bio,
    verification_status: profile?.verification_status ?? (isVerified ? "VERIFIED" : undefined),
  });
}
