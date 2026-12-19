# chug-chug tests

End-to-end tests that drive `index.html` in Chromium (Playwright). Not part of the deployed app.

```bash
cd tests && npm install && npx playwright install chromium
```

**Full suite** against a built-in RESTHeart 9 mock. It starts the mock itself and exits non-zero on failure:

```bash
npm test
```

Covers numpad, presets, date input parsing and shifting, the 4 am day boundary, DST and New Year weeks, edit/cancel/delete, week navigation, the settings dialog, sync between two browsers, offline queue, wrong credentials, local cache cleanup and migration.

**Smoke test against a real RESTHeart server.** It adds, edits and deletes entries with the amounts 9.87/8.76/7.65 ℓ only, and removes them again:

```bash
RH_URL=https://restheart.example.com RH_USER=myuser RH_PASSWORD=... npm run test:real
```

`mock-restheart.js` can also be run alone (`npm run mock`) to try the app at http://localhost:8765 (user `u`, password `p`).
