#!/usr/bin/env bash
# Checks that vendor/tailwind.css has every style the page uses.
# The page loads only the committed, prebuilt vendor/tailwind.css (Vercel and the APK serve it as is),
# so a class added to index.html without rebuilding the CSS shows unstyled.
# Usage: check-tailwind-css.sh [committed-css]   (default: vendor/tailwind.css)
set -euo pipefail
committed="${1:-vendor/tailwind.css}"
built="$(mktemp)"
npx --yes tailwindcss@3.4.17 -c tailwind.config.js -i tailwind.input.css -o "$built" --minify >/dev/null 2>&1
python3 - "$built" "$committed" <<'PY'
import re, sys
def classes(path):
    return set(re.findall(r'\.((?:\\.|[\w-])+)', open(path, encoding='utf-8').read()))
built, committed = classes(sys.argv[1]), classes(sys.argv[2])
missing = sorted(built - committed)
if missing:
    print('FAIL: index.html uses styles that vendor/tailwind.css lacks: ' + ', '.join(m.replace('\\', '') for m in missing))
    print('Rebuild it with: npm run build:css')
    sys.exit(1)
print(f'PASS: vendor/tailwind.css has all {len(built)} styles the page uses.')
PY
