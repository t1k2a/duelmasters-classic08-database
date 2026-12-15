/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./scripts/build-static-pages.ts', './src/growth/**/*.ts', './public/**/*.html', './public/js/analytics.js', './public/js/card-co-adoption.js'],
  safelist: ['grid-cols-3'],
  theme: {
    extend: {},
  },
  plugins: [],
};
