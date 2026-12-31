import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "models/**", "private/**", ".claude/**", "web/js/vendor/**"] },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: "module" },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "max-lines-per-function": [
        "error",
        { max: 50, skipBlankLines: true, skipComments: true, IIFEs: false },
      ],
      "max-depth": ["error", 4],
      complexity: ["error", 15],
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
