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
      // Existing Supabase/provider response adapters use dynamic SDK payloads.
      // Keep these visible as warnings while enforcing the remaining Next.js rules.
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
];
