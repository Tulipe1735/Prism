import antfu from "@antfu/eslint-config";

export default antfu(
  {
    type: "lib",
    stylistic: false,
    typescript: true,
    jsonc: false,
    markdown: false,
    toml: false,
    yaml: false,
    ignores: [
      "**/coverage/**",
      "**/dist/**",
      "**/.next/**",
      "apps/web/next-env.d.ts",
      "release/**",
      ".packaging/**",
      ".release-worktree/**",
    ],
  },
  {
    name: "prism/typescript",
    files: ["**/*.{ts,tsx}"],
    rules: {
      "no-console": "off",
      "test/prefer-lowercase-title": "off",
      "ts/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      // A zod schema and its inferred type share one name.
      "ts/no-redeclare": "off",
      // Prettier lowercases hex digits; this rule insists on uppercase. Prettier owns formatting.
      "unicorn/number-literal-case": "off",
    },
  },
  {
    name: "prism/web",
    files: ["apps/web/**/*.tsx"],
    rules: {
      "ts/explicit-function-return-type": "off",
    },
  },
);
