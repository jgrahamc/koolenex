# Integrator workflow contributions

This contribution series was developed with AI assistance, guided and reviewed by a KNX integrator using Koolenex during everyday ETS work. It is not a validated replacement for ETS device programming.

## Summary

- Dependency refresh and sanitization of converted rich text.
- Atomic SQLite persistence, foreign-key enforcement after export, GA association integrity, clear API errors, safe CSV exports, and loopback HTTP/WebSocket restrictions.
- Compact GA-binding-first group object tables, explicit channel labels, sticky device headers, keyboard-accessible row highlighting, and exact linked object navigation from GA diagrams.
- Consistent accent- and case-insensitive multi-term search across project views; unused group-address filtering. An unlinked group address is not necessarily unused by an external visualization.
- Exact catalog product/application references, default communication objects and editable parameters for offline catalog drafts. Catalog drafts explicitly reject Program/Verify before bus access; real ETS DeviceInstance authoring and device download remain unverified.
- Optional local launcher (port 4000, loopback only, no automatic KNX connection).

## Demonstrations

The screenshots were captured from synthetic data, not a customer's project. The catalog screenshots use product fixtures already present in the upstream repository and an isolated in-memory database with no bus manager.

![binding first](ux-screenshots/01-binding-first.png)
![sticky hardware](ux-screenshots/02-sticky-hardware.png)
![connection object targets](ux-screenshots/03-connection-object-targets.png)
![exact object jump](ux-screenshots/04-exact-object-jump.png)
![ga list search](ux-screenshots/05-ga-list-search.png)
![global search](ux-screenshots/06-global-search.png)
![linked ga search](ux-screenshots/07-linked-ga-search.png)
![orphan filter](ux-screenshots/08-orphan-filter.png)
![catalog application](ux-screenshots/09-catalog-application.png)
![catalog default objects](ux-screenshots/10-catalog-default-objects.png)
![catalog parameters](ux-screenshots/11-catalog-parameters.png)

## Reproduce

After the source changes in the contribution series have been merged, from the repository root:

```sh
(cd client && npm run build)
node docs/ux-screenshots/capture.mjs
node docs/ux-screenshots/capture-catalog.mjs
```

Set `CHROME_PATH` to a Chrome/Chromium executable if necessary. No real KNX bus connection or project database is used.

## Testing boundary

Automated API, parser, database and UI regressions were run against isolated test fixtures. Physical bus programming and device compatibility were not verified. Do not equate an offline application's default object snapshot with an ETS-validated program image.
