import coreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  ...coreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // Business logic never enters apps/web (TRD §2, §25). The web app renders,
      // validates input shape against @househelp/contracts, and forwards.
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@househelp/core", "@househelp/core/*", "@househelp/db", "@househelp/db/*"],
              message:
                "apps/web may not import domain logic or the database. Call the API instead (TRD §2).",
            },
          ],
        },
      ],
    },
  },
  {
    ignores: [".next/**", "node_modules/**"],
  },
];

export default eslintConfig;
