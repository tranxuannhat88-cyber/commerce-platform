import test from "node:test";
import assert from "node:assert/strict";
import {
  applyTemplateToStoreCommand,
  CommandError,
  purchaseSimulatedTemplateLicenseCommand,
  validateStoreTemplateAssignment,
} from "../../lib/server/order-commands.ts";

function makeTemplateDb() {
  return {
    stores: [
      {
        id: "store_1",
        slug: "store-1",
        owner_actor_id: "seller_1",
        organization_id: "seller_1",
        store_name: "Store 1",
        is_active: true,
        active_template_id: "tpl-standard",
        customization: {
          brand_color: "#00BB94",
          accent_color: "#0F172A",
          visible_sections: {
            categories: true,
            featured_products: true,
            about: false,
            contact: true,
            reviews: true,
            policies: true,
            featured_offers: true,
          },
        },
      },
    ],
    offers: [],
    products: [],
    orders: [],
    template_licenses: [] as any[],
    idempotency_records: {},
    inventoryMovements: [],
    ledger: [],
  };
}

const seller1 = { actor_id: "seller_1", role: "seller" as const, scope_id: "seller:seller_1" };
const seller2 = { actor_id: "seller_2", role: "seller" as const, scope_id: "seller:seller_2" };
const guest = { actor_id: "guest_1", role: "guest" as const, scope_id: "guest:guest_1" };

test("validateStoreTemplateAssignment blocks foreign seller, unknown template, and unpaid PAID template", () => {
  const db = makeTemplateDb();

  assert.throws(
    () => validateStoreTemplateAssignment(db as any, seller2, db.stores[0], "tpl_free_minimal"),
    (err: any) => err instanceof CommandError && err.code === "STORE_FORBIDDEN" && err.status === 403
  );

  assert.throws(
    () => validateStoreTemplateAssignment(db as any, seller1, db.stores[0], "tpl-does-not-exist"),
    (err: any) => err instanceof CommandError && err.code === "TEMPLATE_NOT_FOUND" && err.status === 404
  );

  assert.throws(
    () => validateStoreTemplateAssignment(db as any, seller1, db.stores[0], "tpl_premium_corporate_pro"),
    (err: any) => err instanceof CommandError && err.code === "UNAUTHORIZED_TEMPLATE_PURCHASE_REQUIRED" && err.status === 403
  );

  // FREE template passes
  const freeTpl = validateStoreTemplateAssignment(db as any, seller1, db.stores[0], "tpl_free_minimal");
  assert.equal(freeTpl.id, "tpl_free_minimal");
});

test("purchaseSimulatedTemplateLicenseCommand binds server actor_id and unlocks PAID template for applyTemplateToStoreCommand", () => {
  const db = makeTemplateDb();

  assert.throws(
    () => purchaseSimulatedTemplateLicenseCommand(db as any, guest, { templateId: "tpl_premium_corporate_pro" }),
    (err: any) => err instanceof CommandError && err.status === 403
  );

  const { license } = purchaseSimulatedTemplateLicenseCommand(db as any, seller1, { templateId: "tpl_premium_corporate_pro" });
  assert.equal(license.actor_id, "seller_1");
  assert.equal(license.status, "ACTIVE");
  assert.equal(db.template_licenses.length, 1);

  const { store, appliedTemplate } = applyTemplateToStoreCommand(db as any, seller1, {
    storeId: "store_1",
    templateId: "tpl_premium_corporate_pro",
  });
  assert.equal(appliedTemplate.id, "tpl_premium_corporate_pro");
  assert.equal(store.active_template_id, "tpl_premium_corporate_pro");
  // Preserves existing visible_sections.about = false
  assert.equal(store.customization?.visible_sections?.about, false);

  // Re-applying the SAME active template preserves custom #FF0000 brand_color and visible_sections.about = false
  store.customization = {
    ...(store.customization || {}),
    brand_color: "#FF0000",
    visible_sections: { ...(store.customization?.visible_sections || {}), about: false },
  };
  const reapplied = applyTemplateToStoreCommand(db as any, seller1, {
    storeId: "store_1",
    templateId: "tpl_premium_corporate_pro",
  });
  assert.equal(reapplied.store.customization?.brand_color, "#FF0000");
  assert.equal(reapplied.store.customization?.visible_sections?.about, false);

  // Unknown store -> 404 STORE_NOT_FOUND
  assert.throws(
    () => applyTemplateToStoreCommand(db as any, seller1, { storeId: "missing-store", templateId: "tpl_free_minimal" }),
    (err: any) => err instanceof CommandError && err.code === "STORE_NOT_FOUND" && err.status === 404
  );
});
