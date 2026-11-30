import test from "node:test";
import assert from "node:assert/strict";
import {
  addCatalogItemAttachment,
  addCatalogItemGalleryPhotos,
  addCatalogItemVariantRow,
  removeCatalogItemAttachment,
  removeCatalogItemGalleryPhoto,
  removeCatalogItemVariantRow,
  updateCatalogItemVariantField,
  type CatalogItemLike,
} from "../../lib/offers/catalog-item-mutations.ts";

function makeFixture(): CatalogItemLike[] {
  return [
    {
      id: "item-1",
      price: "100.000",
      enable_variants: true,
      variants: [{ id: "var-1", name: "Phiên bản tiêu chuẩn", price: "100.000", compare_price: "" }],
      enable_gallery: true,
      gallery: ["img-1", "img-2"],
      enable_attachments: true,
      attachments: [
        { id: "att-1", name: "spec.pdf", file_url: "blob:spec.pdf", file_type: "pdf", file_size: "10 KB" },
        { id: "att-2", name: "guide.pdf", file_url: "blob:guide.pdf", file_type: "pdf", file_size: "20 KB" },
      ],
    },
    {
      id: "item-2",
      price: "200.000",
      enable_variants: false,
      variants: [{ id: "var-2", name: "Mặc định", price: "200.000", compare_price: "" }],
      enable_gallery: false,
      gallery: [],
      enable_attachments: false,
      attachments: [],
    },
  ];
}

test("StrictMode double-invocation of addCatalogItemVariantRow is idempotent, immutable, and preserves untouched items", () => {
  const prev = makeFixture();
  const prevSnapshot = structuredClone(prev);

  const run1 = addCatalogItemVariantRow(prev, 0, "var-new-1");
  const run2 = addCatalogItemVariantRow(prev, 0, "var-new-1");
  const idempotentAgain = addCatalogItemVariantRow(run1, 0, "var-new-1");

  assert.equal(run1[0].variants.length, 2);
  assert.deepEqual(run1, run2);
  assert.deepEqual(idempotentAgain, run1);
  assert.deepEqual(prev, prevSnapshot, "original prev must not be mutated");
  assert.strictEqual(run1[1], prev[1], "untouched item reference must be preserved");
});

test("updateCatalogItemVariantField and removeCatalogItemVariantRow are immutable and keep at least 1 variant", () => {
  const prev = makeFixture();
  const added = addCatalogItemVariantRow(prev, 0, "var-new-2");
  const updated = updateCatalogItemVariantField(added, 0, 1, "price", "150.000");

  assert.equal(updated[0].variants[1].price, "150.000");
  assert.equal(added[0].variants[1].price, "100.000");
  assert.strictEqual(updated[1], prev[1]);

  const removed = removeCatalogItemVariantRow(updated, 0, 1);
  assert.equal(removed[0].variants.length, 1);
  const keepOne = removeCatalogItemVariantRow(removed, 0, 0);
  assert.equal(keepOne[0].variants.length, 1);
});

test("gallery and attachment mutations deduplicate, cap at 5, and remove only the targeted entry", () => {
  const prev = makeFixture();
  const withPhotos = addCatalogItemGalleryPhotos(prev, 0, ["img-2", "img-3", "img-4", "img-5", "img-6"]);
  assert.deepEqual(withPhotos[0].gallery, ["img-1", "img-2", "img-3", "img-4", "img-5"]);
  assert.equal(prev[0].gallery.length, 2);

  const afterRemovePhoto = removeCatalogItemGalleryPhoto(withPhotos, 0, 1);
  assert.deepEqual(afterRemovePhoto[0].gallery, ["img-1", "img-3", "img-4", "img-5"]);

  const withAtt = addCatalogItemAttachment(prev, 0, {
    id: "att-3",
    name: "manual.pdf",
    file_url: "blob:manual.pdf",
    file_type: "pdf",
    file_size: "5 KB",
  });
  assert.equal(withAtt[0].attachments.length, 3);
  const dupAtt = addCatalogItemAttachment(withAtt, 0, {
    id: "att-4",
    name: "manual.pdf",
    file_url: "blob:manual.pdf",
    file_type: "pdf",
    file_size: "5 KB",
  });
  assert.equal(dupAtt[0].attachments.length, 3);

  const afterRemoveAtt = removeCatalogItemAttachment(withAtt, 0, "att-1");
  assert.deepEqual(
    afterRemoveAtt[0].attachments.map((a) => a.id),
    ["att-2", "att-3"]
  );
  assert.equal(prev[0].attachments.length, 2);
});
