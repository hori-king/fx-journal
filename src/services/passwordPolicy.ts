const supabaseAllowedSymbols = new Set(Array.from("!@#$%^&*()_+-=[]{};'\\:\"|<>?,./`~"));

export const passwordRequirements = [
  { id: "length", label: "12文字以上", test: (value: string) => Array.from(value).length >= 12 },
  { id: "uppercase", label: "英大文字を1文字以上", test: (value: string) => /[A-Z]/.test(value) },
  { id: "lowercase", label: "英小文字を1文字以上", test: (value: string) => /[a-z]/.test(value) },
  { id: "number", label: "数字を1文字以上", test: (value: string) => /[0-9]/.test(value) },
  { id: "symbol", label: "記号を1文字以上", test: (value: string) => Array.from(value).some((character) => supabaseAllowedSymbols.has(character)) },
] as const;

export function getPasswordValidationMessage(password: string): string | null {
  const missing = passwordRequirements
    .filter((requirement) => !requirement.test(password))
    .map((requirement) => requirement.label);

  return missing.length === 0
    ? null
    : `パスワードに不足している条件：${missing.join("、")}。`;
}
