MACHIKA RECEIPT MAKER - website

HOW THE SITE GOES LIVE
- Netlify publishes this folder from the "main" branch of the GitHub repository. Every change saved to "main" goes live
  automatically after Netlify finishes publishing it. There is nothing to build.
- netlify.toml keeps page addresses such as /login and /dashboard working when a page is reloaded, and adds safe browser
  protections (security headers). The file "_redirects" does the same job for the page addresses. Do not delete either file.

WHAT IS IN THIS FOLDER
index.html          all pages of the site (landing page, login and the app screens)
css/base.css        colours, text, buttons, forms
css/layout.css      sidebar, top bar and the tab bar on phones
css/public.css      landing page and login
css/app.css         dashboard, receipts, money, profile, account, admin
css/receipt.css     the receipt that people download (kept exactly as it was)
js/                 the website code, one file for each part (auth, receipts, editor, money, catalog, telegram, admin, ...)
js/config.js        the Supabase address, the public key, the super admin email and the name of the receipt picture bucket
js/utils.js         shared helpers, including errorText(), which turns any error into one plain sentence
sw.js               service worker: opens the site from a saved copy when the internet is slow or off
manifest.webmanifest, icons/, favicon.svg, og-image.png    home-screen install details and the picture shown when the link is shared
robots.txt, sitemap.xml    information for search engines
downloads/          the Android file that the "Download Android app" button gives out

THE OLD ANDROID WRAPPER
android/, www/, capacitor.config.json, package.json and .github/ belong to the first Android app, which is this website packed with
Capacitor (package com.machika.receiptmaker). www/ is a saved copy of the site that sits inside that app, and the GitHub workflow
"Build Machika Receipt Maker APK" builds a test APK from it every time something is saved to "main".
The newer Flutter app (package com.machika.machika_app) is built separately on the owner's computer.

CHECK THESE ON THE LIVE SITE AFTER A CHANGE
Login, create and save a receipt, download the PNG, open a receipt from Receipts, delete a receipt, the Money page,
the Telegram connection and the Super admin pages.
