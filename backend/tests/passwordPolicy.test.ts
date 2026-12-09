import assert from "node:assert/strict";
import test from "node:test";
import { translateAuthError } from "../../src/services/authErrorMessage.ts";
import { getPasswordValidationMessage } from "../../src/services/passwordPolicy.ts";

test("password policy accepts values that satisfy every configured requirement", () => {
  assert.equal(getPasswordValidationMessage("TradeJournal9!"), null);
  assert.equal(getPasswordValidationMessage("Abcdefghij1!"), null);
});

test("password policy rejects passwords shorter than 12 characters", () => {
  assert.match(getPasswordValidationMessage("Trade9!Abc") ?? "", /12文字以上/);
});

test("password policy reports all missing character classes in Japanese", () => {
  assert.equal(
    getPasswordValidationMessage("abcdefghijkl"),
    "パスワードに不足している条件：英大文字を1文字以上、数字を1文字以上、記号を1文字以上。",
  );
});

test("whitespace and symbols outside Supabase's allowed set do not satisfy the symbol requirement", () => {
  assert.match(getPasswordValidationMessage("Password123 ") ?? "", /記号を1文字以上/);
  assert.match(getPasswordValidationMessage("Password123😀") ?? "", /記号を1文字以上/);
});

test("Supabase password policy errors are translated to the configured Japanese requirements", () => {
  assert.equal(
    translateAuthError("Password should be at least 12 characters"),
    "パスワードは12文字以上で入力してください。",
  );
  assert.equal(
    translateAuthError("Password should contain at least one character of each: uppercase, lowercase, digits, symbols"),
    "パスワードは12文字以上で、英大文字・英小文字・数字・記号をすべて含めてください。",
  );
});
