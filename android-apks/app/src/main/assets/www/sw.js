/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "ed0bdc313942e1360fb9547f02cd722a"
  }, {
    "url": "pwa-512x512.png",
    "revision": "535cf307011917224cc63ab2db773628"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b023b96de6fabc4185d15d197a32b1c7"
  }, {
    "url": "manifest.webmanifest",
    "revision": "1ef4903d62e84912bc801c739c9a0f38"
  }, {
    "url": "manifest-watch.webmanifest",
    "revision": "f54ba39c73f2bbeabe8b7a3a86fa875b"
  }, {
    "url": "index.html",
    "revision": "10d2dde8ff2a2bf43d98527aa0e31bd5"
  }, {
    "url": "icon.svg",
    "revision": "d928126b5c85b55a52e4d07300305376"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "133b6c857711c105e4d9a26b0324741e"
  }, {
    "url": "src/assets/images/worksheet_scanner_hero_1796931379995.jpg",
    "revision": "4750855cf1eae1b8dbc47ce966476997"
  }, {
    "url": "src/assets/images/os_wallpaper_light_1796930751277.jpg",
    "revision": "41bdc853fb3ee3a80cdb59a192e78f68"
  }, {
    "url": "src/assets/images/os_wallpaper_dark_1796930751911.jpg",
    "revision": "463b271e3e8960b833b7a4855a8eb72b"
  }, {
    "url": "src/assets/images/lernos_tablet_study_1797266451439.jpg",
    "revision": "75705a7b19b191c3625fc67050800aec"
  }, {
    "url": "src/assets/images/feature_whatsapp_silent_1797374819703.jpg",
    "revision": "6aee173309440659965b22b997b6de81"
  }, {
    "url": "src/assets/images/feature_watch_sync_1797374819945.jpg",
    "revision": "60a945af9ca375617edc906c9a95b687"
  }, {
    "url": "src/assets/images/feature_schulkalender_doc_1797383847526.jpg",
    "revision": "e5cc6aa2581ca8cc95eb1ee3fdf70c10"
  }, {
    "url": "src/assets/images/feature_ki_tutor_study_1797374820069.jpg",
    "revision": "d20c8845e18ac7c017cd93f9b9a67aad"
  }, {
    "url": "src/assets/images/feature_gruppenarbeit_slides_1797374819098.jpg",
    "revision": "eef364d66649aa89c4e4b897201f19fd"
  }, {
    "url": "src/assets/images/feature_gmail_teacher_1797374819815.jpg",
    "revision": "729a32f2b5cc805323c071cb3285496b"
  }, {
    "url": "assets/pdf.worker.min-UqOn5EDC.js",
    "revision": null
  }, {
    "url": "assets/pdf.worker.min-CIqJB0yW.mjs",
    "revision": null
  }, {
    "url": "assets/pdf-CDfbarQh.js",
    "revision": null
  }, {
    "url": "assets/log-out-Cl2cgX3Z.js",
    "revision": null
  }, {
    "url": "assets/index-wfn4bsW2.js",
    "revision": null
  }, {
    "url": "assets/index-DsGRO3Xf.css",
    "revision": null
  }, {
    "url": "assets/googleAuth-BrOHGID5.js",
    "revision": null
  }, {
    "url": "assets/firebase-flWhTmcI.js",
    "revision": null
  }, {
    "url": "assets/cloudSync-C8o_T4UW.js",
    "revision": null
  }, {
    "url": "assets/__vite-browser-external-B5ehT69M.js",
    "revision": null
  }, {
    "url": "assets/LernOsWorkspace-CqK-QHms.js",
    "revision": null
  }, {
    "url": "assets/AdminPortalView-DWU4-o_p.js",
    "revision": null
  }, {
    "url": "assets/aistudio/1797373707645_af0f54cf.gif",
    "revision": null
  }, {
    "url": "assets/aistudio/1797373416112_f0ddaf24.jpg",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "133b6c857711c105e4d9a26b0324741e"
  }, {
    "url": "icon.svg",
    "revision": "d928126b5c85b55a52e4d07300305376"
  }, {
    "url": "manifest-watch.webmanifest",
    "revision": "f54ba39c73f2bbeabe8b7a3a86fa875b"
  }, {
    "url": "pwa-192x192.png",
    "revision": "b023b96de6fabc4185d15d197a32b1c7"
  }, {
    "url": "pwa-512x512.png",
    "revision": "535cf307011917224cc63ab2db773628"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "ed0bdc313942e1360fb9547f02cd722a"
  }, {
    "url": "manifest.webmanifest",
    "revision": "1ef4903d62e84912bc801c739c9a0f38"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/downloads\//, /^\/aaa\/.*\.(apk|zip)$/i, /^\/__\//]
  }));

}));
