# Publishing Guide — Figma Community & Chrome Web Store

Everything is deployed on your free Cloudflare Workers relay and synced to GitHub:
- **Relay URL**: `https://casestudy-importer-behance.muddassir123015.workers.dev`
- **Health Check**: `https://casestudy-importer-behance.muddassir123015.workers.dev/api/health`
- **Privacy Policy**: `https://casestudy-importer-behance.muddassir123015.workers.dev/privacy`
- **GitHub Source**: `https://github.com/Muddassir123015/casestudy-importer-behance`

---

## Part 1: Publish to Figma Community

1. Open **Figma Desktop** → **Plugins & widgets → Development**.
2. Hover over **Behance to Figma** (`/Users/mac/Documents/CaseStudy-Importer-Behance`) → **`⋯`** → **Publish…**
3. If prompted to replace the placeholder `"id"`, let Figma generate a real numeric Plugin ID (or copy the ID from **New plugin…** into `manifest.json`).
4. Upload artwork from `Documents/CaseStudy-Importer-Behance/assets/community/`:
   - **Icon (`128×128` PNG)**: `icon-128.png`
   - **Cover (`1920×960` PNG/JPG, 2:1)**: `cover-1920x960.png`
   - *(Optional Slides 2–3, `1920×960`)*: Screenshot of an imported Behance case study inside Figma and the 1-click Chrome Extension flow.
5. Listing metadata:
   - **Name**: `Behance to Figma`
   - **Tagline**: `Import Behance case studies—4K images, animated GIFs, videos & photo grids—in exact hierarchy.`
   - **Category**: `Import` / `Productivity`
   - **Tags**: `behance`, `case study`, `portfolio`, `import`, `gif`, `video`, `moodboard`
   - **Privacy Policy URL**: `https://casestudy-importer-behance.muddassir123015.workers.dev/privacy`
   - **Support URL**: `https://github.com/Muddassir123015/casestudy-importer-behance`
   - **Pricing**: Free
6. **Review notes / disclosures** (include in description):
   - Independent community tool — not affiliated with Adobe/Behance or Figma.
   - Uses a free Cloudflare Workers relay solely to stream CORS-restricted media and store temporary 6-character Sync Codes (auto-deleted after 10 minutes).
   - No accounts, passwords, or cookies are collected.
   - Native video fills (`createVideoAsync`) require a paid Figma team (Education, Pro, Organization); Free Starter plans get crisp poster frames with links.
   - Only import case studies you own or have permission to reference.

---

## Part 2: Publish to Chrome Web Store

1. Go to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time \$5 Google registration fee).
2. Click **New item** and upload:
   - **`/Users/mac/Documents/CaseStudy-Importer-Behance/casestudy-capture-chrome-extension.zip`**
   - *(To rebuild the ZIP anytime: `npm run package:extension`)*
3. Store listing details:
   - **Name**: `Behance to Figma`
   - **Summary**: `Capture open Behance case studies (4K images, GIFs, videos, photo grids) into a 6-character Sync Code for Figma.`
   - **Category**: `Productivity` / `Developer Tools`
   - **Icon (`128×128` PNG)**: `assets/community/icon-128.png`
   - **Screenshots (at least 1, recommended 2–3)**: **`1280×800`** px (`16:10`, 24-bit PNG or JPG, **no transparency / alpha channel**)
   - **Small Promo Tile (optional)**: **`440×280`** px (PNG/JPG, **no transparency**)
   - **Marquee Promo Tile (optional, featured only)**: **`1400×560`** px (PNG/JPG, **no transparency**)
   - **Homepage URL**: `https://github.com/Muddassir123015/casestudy-importer-behance`
   - **Privacy Policy URL**: `https://casestudy-importer-behance.muddassir123015.workers.dev/privacy`
4. **Privacy tab — Single Purpose & Permission Justifications** (copy & paste):
   - **Single purpose**: Captures the structure and public media URLs of the currently active Behance case study tab when clicked by the user, generating a temporary 6-character Sync Code to import into Figma.
   - **`activeTab`**: Needed only when the user clicks the extension icon to identify and read the active Behance gallery tab.
   - **`scripting`**: Needed to run the on-demand page extractor script only after the user clicks **Capture for Figma**.
   - **`host_permissions` (`https://casestudy-importer-behance.muddassir123015.workers.dev/*`)**: Used exclusively to submit the captured case study JSON to the relay and receive the ephemeral 6-character Sync Code (auto-deleted after 10 minutes).
   - **Remote code**: `No` (all JavaScript is bundled inside the extension package).
   - **Data usage**: No personal data, browsing history, cookies, or credentials are collected, sold, or used for ads/analytics.

5. Submit for review (typically 1–3 business days). Once approved, link the Chrome Web Store URL inside the Figma plugin's `ui.html` and Community listing!
