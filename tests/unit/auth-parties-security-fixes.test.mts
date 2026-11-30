import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PhoneNormalizationService } from "../../lib/auth/phone.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");

test("TD02: PhoneNormalizationService.isValidPhone rejects '123' and invalid inputs, accepts VN and valid E.164", () => {
  assert.equal(PhoneNormalizationService.isValidPhone("123"), false);
  assert.equal(PhoneNormalizationService.isValidPhone(""), false);
  assert.equal(PhoneNormalizationService.isValidPhone("   "), false);
  assert.equal(PhoneNormalizationService.isValidPhone("+123"), false);
  assert.equal(PhoneNormalizationService.isValidPhone("+0123456789"), false);
  assert.equal(PhoneNormalizationService.isValidPhone("0123456789"), false);

  assert.equal(PhoneNormalizationService.isValidPhone("0988 123 456"), true);
  assert.equal(PhoneNormalizationService.isValidPhone("0988.123.456"), true);
  assert.equal(PhoneNormalizationService.isValidPhone("+84988123456"), true);
  assert.equal(PhoneNormalizationService.isValidPhone("+1 415-555-2671"), true);
  assert.equal(PhoneNormalizationService.isValidPhone("+447911123456"), true);
});

test("TD02: all 3 phone OTP entry points use PhoneNormalizationService.isValidPhone without startsWith('+') bypass", () => {
  const files = [
    "app/(auth)/login/page.tsx",
    "components/auth/unified-auth-modal.tsx",
    "app/(dashboard)/settings/security/page.tsx",
  ];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(content, /PhoneNormalizationService\.isValidPhone\(/, `${rel} must call PhoneNormalizationService.isValidPhone`);
    assert.doesNotMatch(
      content,
      /!PhoneNormalizationService\.isValidVietnamPhone\([^)]+\)\s*&&\s*!normalized\.startsWith\("\+"\)/,
      `${rel} must not contain old startsWith("+") bypass`
    );
  }
});

test("TD56: settings/security page syncs recoveryEmail with currentUser?.primary_email after hydration", () => {
  const content = fs.readFileSync(path.join(ROOT, "app/(dashboard)/settings/security/page.tsx"), "utf8");
  assert.match(content, /useEffect\(\(\)\s*=>\s*\{\s*setRecoveryEmail\(currentUser\?\.primary_email \|\| ""\);\s*\},\s*\[currentUser\?\.primary_email\]\)/);
});

test("TD53: parties page merges real orders into BusinessParty list deduplicated by normalized phone", () => {
  const content = fs.readFileSync(path.join(ROOT, "app/(dashboard)/parties/page.tsx"), "utf8");
  assert.match(content, /useCommerceStore\(\)/);
  assert.match(content, /orders/);
  assert.match(content, /PhoneNormalizationService\.normalize/);
  assert.match(content, /customer_name/);
  assert.match(content, /customer_phone/);
  assert.match(content, /shipping_address\?\.full_address/);
});

test("TD04: store.ts isolates store per context so switching to a new Organization does not leak Personal store.slug", () => {
  const storeSource = fs.readFileSync(path.join(ROOT, "lib/db/store.ts"), "utf8");
  assert.match(storeSource, /export function createEmptyContextStore\(/);
  assert.match(storeSource, /export function doesStoreBelongToContext\(/);
  assert.match(storeSource, /export function resolveContextStore\(/);
  assert.match(storeSource, /const effectiveStore = resolveContextStore\(currentContext, store\);/);
  assert.match(storeSource, /store:\s*effectiveStore,/);

  // Verify createOrganization and switchContext both isolate store via STORAGE_KEYS.STORES
  assert.match(storeSource, /const emptyOrgStore = createEmptyContextStore\(orgId,\s*"ORGANIZATION"\);/);
  assert.match(storeSource, /const nextStore = resolveContextStore\(ctx,\s*currentStoredStore,\s*storesMap\);/);
});
