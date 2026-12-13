/** Builds vendor/tailwind.css from the classes used in index.html (run: npm run build:css). */
module.exports = {
  content: ['./index.html'],
  theme: { extend: {} },
  plugins: []
};
