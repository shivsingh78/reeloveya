import { FlatCompat } from "@eslint/eslintrc";
const compat = new FlatCompat({ baseDirectory: import.meta.dirname });
const eslintConfig = [
  { ignores: [".next*/**", "node_modules/**", "data/**", ".e2e-data-*/**", "next-env.d.ts", "drizzle/**"] },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  // Provider payloads are untyped JSON and are validated at runtime; `<img>` serves private, local media.
  { rules: { "@typescript-eslint/no-explicit-any": "off", "@next/next/no-img-element": "off", "@typescript-eslint/no-unused-vars": ["error", { ignoreRestSiblings: true }] } },
  // The window program is loaded by Electron, not bundled.
  { files: ["desktop/**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
];
export default eslintConfig;
