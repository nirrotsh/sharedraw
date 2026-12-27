import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";

export default [
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      parser: ts.parser,
      parserOptions: { projectService: true },
    },
    plugins: { "@typescript-eslint": ts.plugin, "react-hooks": hooks },
    rules: {
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": [
        "error",
        { checksVoidReturn: { attributes: false } },
      ],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "(^|/)(worker|tests)(/|$)|^(node:|cloudflare:)|^(better-auth|miniflare|@playwright/test)(/|$)",
              message:
                "Browser modules must not depend on Worker, Node or test code.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["worker/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "(^|/)tests(/|$)|(^|/)src/(?!(shared|contracts|sync)(\\.ts)?$)|^(react|react-dom|lucide-react|@excalidraw/excalidraw|vite|miniflare|@playwright/test)(/|$)",
              message:
                "Only shared protocol, contract and sync modules may cross into the Worker.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/shared.ts", "src/sync.ts", "src/contracts.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex:
                "^(?!\\./(shared|contracts|sync)(\\.ts)?$|@excalidraw/excalidraw/element/types$)",
              message:
                "Shared modules may depend only on other shared modules and editor element types.",
            },
            {
              regex: "^@excalidraw/excalidraw/element/types$",
              allowTypeImports: true,
              message: "Use a type-only editor import.",
            },
          ],
        },
      ],
    },
  },
];
