# UI polish verification
Lucide 0.468.0 official SVG paths, source: https://github.com/lucide-icons/lucide/tree/0.468.0/icons ; license: public/licenses/lucide.txt. No icon package or network access.
CSS and React provide lightweight UI feedback instead of adding Motion/Sonner. Canvas and project formats are unchanged. Critical warnings remain. No OS photo-save success is inferred.
Existing Playwright 1.56.1 infrastructure is reused. axe-core (MPL-2.0) is test-only, not shipped. After auditing exact packages, in an isolated checkout:
```sh
npm ci --ignore-scripts
npm install --no-save --package-lock=false --ignore-scripts playwright@1.56.1 axe-core@4.11.3
npm run typecheck && npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```
In another terminal with audited Chromium (CHROME_BIN optional), run `node scripts/test_ui_polish.mjs` and existing zoom and language regressions. Review all axe violations; button-name regression is gated on toolbar. Check iOS 15+, Android, real gestures, keyboard, reduced motion, offline use and save cancellation before release.
