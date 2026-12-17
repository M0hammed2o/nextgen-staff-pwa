# Installing NextGen POS (any tenant)

The same build serves every NextGen POS client. The app is named "NextGen POS" with neutral icons; the
business name/branding shows only after login, from the tenant's own data. Nothing tenant-specific is baked in.
Updates install themselves: the service worker updates in the background and the new version loads on the next
launch (registerType autoUpdate).

Requires HTTPS (or localhost). Installing gives a standalone window, an icon and a cached app shell. It does NOT
give USB/serial access to printers or the drawer (use the local print bridge) and does NOT enable offline sales
(see NextGen-Client-AiCHA/OFFLINE_LIMITATION.md).

- Windows (Chrome or Edge): open the POS URL, click the Install icon in the address bar (or menu > Install NextGen
  POS / Apps > Install this site as an app). Pin to taskbar. Or use the Install button on the Printer Test page.
- Android (Chrome): open the URL, menu > Install app (or the Install button). The icon appears on the home screen.
- iPad/iPhone (Safari only): open the URL, Share > Add to Home Screen > Add. Safari never shows an install prompt.

Verification (2026-12-17, Edge headless via CDP, vite preview of the production build): manifest parsed with no
errors; Page.getInstallabilityErrors returned only "in-incognito" (headless profile), no icon/manifest/service-worker
errors; service worker activated.
