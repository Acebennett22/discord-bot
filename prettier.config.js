// Prettier config matching the existing code style: single quotes,
// semicolons, 2-space indent, trailing commas. The repo was NOT
// mass-reformatted when this landed — format files you touch
// (editor format-on-save, or `npm run format -- <files>`), not the
// whole tree, so diffs stay reviewable.
module.exports = {
  singleQuote: true,
  semi: true,
  tabWidth: 2,
  useTabs: false,
  trailingComma: 'all',
  printWidth: 120,
  arrowParens: 'always',
  bracketSpacing: true,
  endOfLine: 'lf',
};
