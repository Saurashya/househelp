// @ts-check
import eslint from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * The rules below are the TRD's structural guarantees expressed as lint. They are
 * not style preferences — each one names a specific way this system breaks.
 */
export const househelpGuards = {
  'no-restricted-syntax': [
    'error',
    {
      // §7 trap 3 / §14.5: all raw SQL is tagged-template $queryRaw with ${} params.
      selector: "MemberExpression[property.name=/^\\$(queryRawUnsafe|executeRawUnsafe)$/]",
      message: '$queryRawUnsafe is banned. Use tagged-template $queryRaw with ${} parameters.',
    },
    {
      // §7 trap 2: raw on the root client inside a transaction escapes it, so
      // FOR UPDATE locks nothing. Only TransactionHost may hold PrismaService.
      selector:
        "PropertyDefinition[key.name='prisma'] > TSTypeAnnotation TSTypeReference[typeName.name='PrismaService']",
      message: 'Inject TransactionHost, not PrismaService. Raw calls must go through txHost.db.',
    },
    {
      // §4, §20: CreditsService.apply() is the only write path to money.
      selector:
        "MemberExpression[property.name=/^(creditAccount|creditLedger)$/]",
      message:
        'Only CreditsModule may touch credit_accounts / credit_ledger. Go through CreditsService.apply().',
    },
  ],
};

export default tseslint.config(
  { ignores: ['eslint.config.mjs', 'dist/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.node },
      sourceType: 'commonjs',
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'off',
      ...househelpGuards,
    },
  },
  {
    // CreditsModule is the one place allowed to reach the ledger directly.
    files: ['src/credits/**/*.ts'],
    rules: { 'no-restricted-syntax': 'off' },
  },
);
