import test from "node:test";
import assert from "node:assert/strict";
import {
  profileDraft,
  profileChanges,
  confirmedProfileUpdate
} from "./salesProfileEditorModel.mjs";

const profile = {
  id: "9007199254740993",
  profileRevision: "a".repeat(64),
  industry: "Manufacturing",
  addressLine1: "Industrial Road",
  addressLine2: null,
  cityProvince: "Caloocan",
  postalCode: "1400"
};

test("initial profile preserves structured address fields", () => {
  const draft = profileDraft(profile);
  assert.equal(draft.addressLine1, "Industrial Road");
  assert.equal(draft.addressLine2, "");
  assert.equal(draft.postalCode, "1400");
});

test("unchanged profile produces no update", () => {
  assert.deepEqual(
    profileChanges(profile, profileDraft(profile)),
    {}
  );
});

test("only changed permitted fields are submitted", () => {
  const draft = {
    ...profileDraft(profile),
    industry: " Engineering ",
    companyName: "Unauthorized change",
    paymentTerms: "Unauthorized change"
  };

  assert.deepEqual(profileChanges(profile, draft), {
    industry: "Engineering"
  });
});

test("explicit field clearing uses null", () => {
  assert.deepEqual(profileChanges(profile, {
    ...profileDraft(profile),
    industry: "   "
  }), { industry: null });
});

test("save confirmation requires exact identity and returned values", () => {
  const changes = { industry: "Engineering" };

  const result = {
    ...profile,
    ...changes,
    profileRevision: "b".repeat(64)
  };

  assert.equal(
    confirmedProfileUpdate(profile, changes, result),
    true
  );

  for (const invalid of [
    null,
    { ...result, id: "9007199254740994" },
    { ...result, industry: "Manufacturing" },
    { ...result, profileRevision: undefined },
    { ...result, addressLine2: undefined }
  ]) {
    assert.equal(
      confirmedProfileUpdate(profile, changes, invalid),
      false
    );
  }
});
test("editing one field preserves untouched legacy values", () => {
  const original = {
    ...profile,
    industry: " Manufacturing ",
    addressLine2: ""
  };

  assert.deepEqual(profileChanges(original, {
    ...profileDraft(original),
    postalCode: "1401"
  }), {
    postalCode: "1401"
  });
});