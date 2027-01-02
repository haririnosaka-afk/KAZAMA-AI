import { FlatCompat } from "@eslint/eslintrc";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const compat = new FlatCompat({
  baseDirectory: dirname(fileURLToPath(import.meta.url)),
});

export default [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // Existing dynamic SDK payload adapters are retained as visible warnings.
      "@typescript-eslint/no-explicit-any": "warn",
      // Legacy mutable declarations are reported without blocking production builds.
      "prefer-const": "warn",
    },
  },
];
