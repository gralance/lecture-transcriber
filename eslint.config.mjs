import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "models/**", "private/**", ".claude/**"] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: "module" },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none", ignoreRestSiblings: true }],
    },
  },
  {
    files: [
      "server.js",
      "lib/**/*.{js,mjs}",
      "tools/**/*.{js,mjs}",
      "test/**/*.mjs",
      "web/test/**/*.mjs",
      "eslint.config.mjs",
    ],
    languageOptions: { globals: globals.node },
  },
  { files: ["public/**/*.js", "web/**/*.js"], languageOptions: { globals: globals.browser } },
  {
    files: ["public/capture-worklet.js", "web/capture-worklet.js"],
    languageOptions: { globals: globals.audioWorklet },
  },
  prettier,
];
