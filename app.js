/* ──────────────────────────────────────────────
   Optimized App Logic, Multi-Image Detail Page & Stock Qty
────────────────────────────────────────────── */

const fallbackImg = "data:image/svg+xml;charset=UTF-8,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27300%27 height=%27300%27 viewBox=%270 0 300 300%27%3E%3Crect width=%27300%27 height=%27300%27 fill=%27transparent%27/%3E%3Ctext x=%2750%25%27 y=%2750%25%27 dominant-baseline=%27middle%27 text-anchor=%27middle%27 font-family=%27sans-serif%27 font-weight=%27bold%27 font-size=%2722%27 fill=%27%239ca3af%27%3ENo Image%3C/text%3E%3C/svg%3E";
const CACHE_KEY = 'gz_cache_v8';
const DEFAULT_TITLE = 'Gizmo Myanmar';
const TRACK_EXPIRE_MS = 20 * 24 * 60 * 60 * 1000;
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCIGOmt8zpPatkBO4GRqXPBV6YJX8Yqu3I",
  authDomain: "gizmo-attendance.firebaseapp.com",
  databaseURL: "https://gizmo-attendance-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "gizmo-attendance",
  storageBucket: "gizmo-attendance.firebasestorage.app",
  messagingSenderId: "7806025755",
  appId: "1:7806025755:web:ed43f9d95ced51f75878be"
};

let firestoreClientPromise = null;
function getFirestoreClient() {
  if (!firestoreClientPromise) {
    firestoreClientPromise = Promise.all([
      import("https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js")
    ]).then(([appMod, fsMod]) => {
      const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(FIREBASE_CONFIG);
      const db = fsMod.getFirestore(app);
      return {
        db,
        collection: fsMod.collection,
        doc: fsMod.doc,
        getDoc: fsMod.getDoc,
        getDocs: fsMod.getDocs
      };
    }).catch((err) => {
      firestoreClientPromise = null;
      throw err;
    });
  }
  return firestoreClientPromise;
}

function parseParcelStep(p) {
  if (p && p.step !== undefined && p.step !== null && String(p.step).trim() !== '' && Number.isFinite(Number(p.step))) {
    return Math.min(4, Math.max(1, Math.floor(Number(p.step))));
  }
  const raw = String((p && p.status) || 's1').trim().toLowerCase();
  const num = parseInt(raw.replace(/^[sct]/, ''), 10);
  return Number.isFinite(num) ? Math.min(4, Math.max(1, num)) : 1;
}

function parseParcelOrigin(p) {
  const o = String((p && p.origin) || '').trim().toLowerCase();
  if (['s', 'c', 't'].includes(o)) return o;
  const raw = String((p && p.status) || 's1').trim().toLowerCase();
  return ['s', 'c', 't'].includes(raw[0]) ? raw[0] : 's';
}

function isParcelExpired(p, now = Date.now()) {
  if (parseParcelStep(p) < 4) return false;
  const dAt = Number(p && p.deliveredAt);
  if (!Number.isFinite(dAt) || dAt <= 0) return false;
  return (now - dAt) >= TRACK_EXPIRE_MS;
}

let allProducts = [];
let filteredProducts = [];
let displayLimit = 8;
const PER_PAGE = 8;
let orderProd = '';
let orderStock = null;
let orderProductUrl = '';
let searchTimeout;

// Routing & Second Page State
let activeProductId = null;
let activeProduct = null;
let catalogScrollY = 0;
let currentGalleryImages = [];
let currentGalleryIdx = 0;
let hasLoadedOnce = false;
let hasSyncedFromServer = false;
let isFetchingProducts = false;
let hasSliders = false;
let productNotFoundState = 'none';

// Cached DOM Elements
let fabUpEl = null;

const safeGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
const safeRemove = (k) => { try { localStorage.removeItem(k); } catch (e) {} };

const esc = (t) => (t ?? '').toString().replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

function optImg(url, width = 500) {
  if (typeof url !== 'string' || !url.includes('ik.imagekit.io') || url.includes('tr=')) return url || fallbackImg;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}tr=w-${width},f-auto,q-80`;
}

function getCategoryLabel(brand) {
  const b = String(brand || '').toLowerCase().trim();
  if (b === 'accessories') return 'Accessories & Gadgets';
  if (b === 'home') return 'Home Appliances';
  if (!b) return 'Products';
  return b.replace(/\b\w/g, ch => ch.toUpperCase());
}

function splitUrlInput(raw) {
  const lines = String(raw || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
  const parts = [];
  lines.forEach(line => {
    line.split(/,\s*(?=https?:\/\/)|,\s+/i).forEach(p => {
      const c = p.trim().replace(/^,+|,+$/g, '');
      if (c) parts.push(c);
    });
  });
  return parts;
}

// Product multi-image helper (backward compatible with single `img`)
function getProductImages(item) {
  if (!item || typeof item !== 'object') return [fallbackImg];
  const seen = new Set();
  const list = [];
  const pushUrl = (raw) => {
    if (typeof raw !== 'string') return;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    list.push(clean);
  };

  if (typeof item.img === 'string') pushUrl(item.img);

  if (Array.isArray(item.images)) {
    item.images.forEach(pushUrl);
  } else if (typeof item.images === 'string' && item.images.trim()) {
    splitUrlInput(item.images).forEach(pushUrl);
  }

  return list.length > 0 ? list : [fallbackImg];
}

// Product In-Stock Qty helper (returns integer >= 0, or null if not set)
function getProductStock(item) {
  const raw = item ? item.stock : undefined;
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

function getProductIdFromHash() {
  const hash = window.location.hash || '';
  if (!hash.startsWith('#product/')) return null;
  const raw = hash.slice('#product/'.length);
  if (!raw) return null;
  try { return decodeURIComponent(raw); } catch (e) { return raw; }
}

function getCatalogUrl() {
  return (window.location.origin && window.location.origin !== 'null')
    ? `${window.location.origin}${window.location.pathname}${window.location.search}`
    : window.location.href.split('#')[0];
}

function buildProductUrl(id) {
  return `${getCatalogUrl()}#product/${encodeURIComponent(id)}`;
}

function findProductById(id) {
  if (!id) return null;
  return allProducts.find(p => String(p.id || '') === String(id)) || null;
}

function normalizePhone(p) {
  if (!p) return '';
  let s = p.toString().replace(/[-.\s+]/g, '');
  if (s.startsWith('959')) return '09' + s.substring(3);
  if (s.startsWith('9509')) return '09' + s.substring(4);
  if (s.startsWith('9') && s.length > 8) return '0' + s;
  return s;
}

/* ──────────────────────────────────────────────
   Slider Initialization
────────────────────────────────────────────── */
let globalSliderInterval;
let sliderAbortController = null;

function syncHeroVisibility(show) {
  const hero = document.getElementById('mainSlider');
  if (hero) hero.style.display = (show && hasSliders) ? 'block' : 'none';
}

function initSlider() {
  const track = document.getElementById('sliderTrack');
  if (!track) return;

  clearInterval(globalSliderInterval);
  if (sliderAbortController) sliderAbortController.abort();
  sliderAbortController = new AbortController();
  const { signal } = sliderAbortController;
  const oldClones = track.querySelectorAll('#first-clone, #last-clone');
  oldClones.forEach(c => c.remove());

  const slides = document.querySelectorAll('.slider-track .slide');
  const dotsContainer = document.getElementById('sliderDots');
  const prevBtn = document.getElementById('sliderPrev');
  const nextBtn = document.getElementById('sliderNext');
  const totalOriginalSlides = slides.length;

  if (dotsContainer) dotsContainer.innerHTML = '';
  track.style.transform = 'translateX(0%)';

  const hasMultiple = totalOriginalSlides > 1;
  if (prevBtn) prevBtn.hidden = !hasMultiple;
  if (nextBtn) nextBtn.hidden = !hasMultiple;
  if (dotsContainer) dotsContainer.hidden = !hasMultiple;

  if (totalOriginalSlides === 0) {
    hasSliders = false;
    syncHeroVisibility(false);
    return;
  }

  if (totalOriginalSlides <= 1) return;

  const firstClone = slides[0].cloneNode(true);
  const lastClone = slides[totalOriginalSlides - 1].cloneNode(true);
  firstClone.id = 'first-clone';
  lastClone.id = 'last-clone';

  const firstImg = firstClone.querySelector('img');
  const lastImg = lastClone.querySelector('img');
  if (firstImg) firstImg.removeAttribute('loading');
  if (lastImg) lastImg.removeAttribute('loading');

  firstClone.setAttribute('aria-hidden', 'true');
  lastClone.setAttribute('aria-hidden', 'true');

  track.appendChild(firstClone);
  track.insertBefore(lastClone, slides[0]);

  let currentSlide = 1;
  let isTransitioning = false;
  let transitionTimeout;
  signal.addEventListener('abort', () => clearTimeout(transitionTimeout), { once: true });

  track.style.transform = `translateX(-${currentSlide * 100}%)`;

  for (let i = 0; i < totalOriginalSlides; i++) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.classList.add('dot');
    dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
    dot.setAttribute('aria-current', i === 0 ? 'true' : 'false');
    if (i === 0) dot.classList.add('active');

    dot.addEventListener('click', () => { if (!isTransitioning) goToSlide(i + 1); });

    dotsContainer.appendChild(dot);
  }
  const dots = document.querySelectorAll('.slider-dots .dot');

  function updateDots() {
    let activeIndex = currentSlide - 1;
    if (currentSlide === 0) activeIndex = totalOriginalSlides - 1;
    if (currentSlide === totalOriginalSlides + 1) activeIndex = 0;
    dots.forEach((d, idx) => {
      const isAct = idx === activeIndex;
      d.classList.toggle('active', isAct);
      d.setAttribute('aria-current', isAct ? 'true' : 'false');
    });
  }

  function goToSlide(index) {
    if (isTransitioning || currentSlide === index) return;
    currentSlide = index;
    isTransitioning = true;
    track.style.transition = 'transform 0.5s cubic-bezier(0.25, 1, 0.5, 1)';
    track.style.transform = `translateX(-${currentSlide * 100}%)`;
    updateDots();
    resetInterval();

    clearTimeout(transitionTimeout);
    transitionTimeout = setTimeout(() => {
      if (isTransitioning) handleBoundary();
    }, 550);
  }

  function handleBoundary() {
    isTransitioning = false;
    if (track.children[currentSlide] && track.children[currentSlide].id === 'first-clone') {
      track.style.transition = 'none';
      currentSlide = 1;
      track.style.transform = `translateX(-${currentSlide * 100}%)`;
    }
    if (track.children[currentSlide] && track.children[currentSlide].id === 'last-clone') {
      track.style.transition = 'none';
      currentSlide = totalOriginalSlides;
      track.style.transform = `translateX(-${currentSlide * 100}%)`;
    }
    updateDots();
  }

  let startX = 0;
  let startY = 0;
  let isMultiTouch = false;
  track.addEventListener('touchstart', (e) => {
    if (!e.touches) return;
    if (e.touches.length > 1) {
      isMultiTouch = true;
      return;
    }
    isMultiTouch = false;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    clearInterval(globalSliderInterval);
  }, { passive: true, signal });

  track.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) isMultiTouch = true;
  }, { passive: true, signal });

  track.addEventListener('touchend', (e) => {
    if (isMultiTouch || !e.changedTouches || !e.changedTouches.length) {
      isMultiTouch = false;
      resetInterval();
      return;
    }
    const diffX = startX - e.changedTouches[0].clientX;
    const diffY = startY - e.changedTouches[0].clientY;
    if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) * 1.2 && !isTransitioning) {
      if (diffX > 0) goToSlide(currentSlide + 1);
      else goToSlide(currentSlide - 1);
    } else {
      resetInterval();
    }
  }, { signal });

  if (prevBtn) prevBtn.addEventListener('click', () => { if (!isTransitioning) goToSlide(currentSlide - 1); }, { signal });
  if (nextBtn) nextBtn.addEventListener('click', () => { if (!isTransitioning) goToSlide(currentSlide + 1); }, { signal });

  track.addEventListener('transitionend', handleBoundary, { signal });

  function resetInterval() {
    clearInterval(globalSliderInterval);
    globalSliderInterval = setInterval(() => {
      const hero = document.getElementById('mainSlider');
      if (hero && hero.style.display !== 'none' && !document.hidden && !document.body.classList.contains('in-product')) {
        goToSlide(currentSlide + 1);
      }
    }, 3500);
  }

  resetInterval();

  let resizeTimer;
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    track.style.transition = 'none';
    resizeTimer = setTimeout(() => {
      track.style.transform = `translateX(-${currentSlide * 100}%)`;
      isTransitioning = false;
    }, 50);
  }, { signal });
}

/* ──────────────────────────────────────────────
   Boot & Global Event Binding
────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', () => {
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }
  window.scrollTo(0, 0);

  fabUpEl = document.getElementById('fabUp');
  const isDark = document.body.classList.contains('dark');
  const tb = document.getElementById('themeToggleBtn');
  if (tb) tb.textContent = isDark ? '☀️' : '🌙';

  const cy = document.getElementById('copyYear');
  if (cy) cy.textContent = String(Math.max(2027, new Date().getFullYear()));

  // Disable iOS Safari pinch-to-zoom on page
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
    document.addEventListener(evt, (e) => { e.preventDefault(); }, { passive: false });
  });
  document.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches.length > 1) e.preventDefault();
  }, { passive: false });

  // Delegate clicks on front-page & related-product cards
  document.addEventListener('click', (e) => {
    const card = e.target.closest('a.prd-card[data-id]');
    if (!card) return;
    // Allow Cmd/Ctrl/Shift/Alt/Middle-click to open link in new tab
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    navigateToProduct(card.dataset.id);
  });

  // Sync product gallery carousel scroll -> active thumb & counter
  const carousel = document.getElementById('pd-carousel');
  if (carousel) {
    let galRaf = false;
    carousel.addEventListener('scroll', () => {
      if (galRaf) return;
      galRaf = true;
      window.requestAnimationFrame(() => {
        const w = carousel.clientWidth;
        if (w > 0 && currentGalleryImages.length > 0) {
          const idx = Math.max(0, Math.min(currentGalleryImages.length - 1, Math.round(carousel.scrollLeft / w)));
          if (idx !== currentGalleryIdx) updateGalleryUI(idx);
        }
        galRaf = false;
      });
    }, { passive: true });

    let galResizeTimer;
    let lastGalWidth = window.innerWidth;
    window.addEventListener('resize', () => {
      if (window.innerWidth === lastGalWidth) return;
      lastGalWidth = window.innerWidth;
      if (!activeProductId || currentGalleryImages.length <= 1) return;
      clearTimeout(galResizeTimer);
      galResizeTimer = setTimeout(() => {
        goToGalleryIndex(currentGalleryIdx, false);
      }, 60);
    }, { passive: true });
  }

  // Lightbox swipe navigation (single-finger horizontal swipe only)
  const imgModal = document.getElementById('img-modal');
  if (imgModal) {
    let lbStartX = 0;
    let lbStartY = 0;
    let lbMultiTouch = false;
    imgModal.addEventListener('touchstart', (e) => {
      if (!e.touches) return;
      if (e.touches.length > 1) {
        lbMultiTouch = true;
        return;
      }
      lbMultiTouch = false;
      lbStartX = e.touches[0].clientX;
      lbStartY = e.touches[0].clientY;
    }, { passive: true });
    imgModal.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length > 1) lbMultiTouch = true;
    }, { passive: true });
    imgModal.addEventListener('touchend', (e) => {
      if (lbMultiTouch || currentGalleryImages.length <= 1 || !e.changedTouches || !e.changedTouches.length) {
        lbMultiTouch = false;
        return;
      }
      const diffX = lbStartX - e.changedTouches[0].clientX;
      const diffY = lbStartY - e.changedTouches[0].clientY;
      if (Math.abs(diffX) > 50 && Math.abs(diffX) > Math.abs(diffY) * 1.2) {
        if (diffX > 0) stepLightbox(1);
        else stepLightbox(-1);
      }
    }, { passive: true });
  }

  // Infinite scroll observer on front page
  const lmWrap = document.getElementById('lm-wrap');
  if (lmWrap && scrollObserver) scrollObserver.observe(lmWrap);

  // Clean up old cache versions silently
  safeRemove('gz_cache_v6');
  safeRemove('gz_cache_v7');

  // If user landed directly on #product/<id>, show loading skeleton immediately
  const initialProductId = getProductIdFromHash();
  if (initialProductId) {
    showProductLoading(initialProductId);
  }

  fetchProducts(false);
});

function applyDark(on) {
  document.body.classList.toggle('dark', on);
  const tb = document.getElementById('themeToggleBtn');
  if (tb) tb.textContent = on ? '☀️' : '🌙';
  const tcMeta = document.getElementById('theme-color-meta');
  if (tcMeta) tcMeta.setAttribute('content', on ? '#0C0F14' : '#FFFFFF');
}

function toggleDark() {
  const on = !document.body.classList.contains('dark');
  applyDark(on);
  safeSet('gz_dark', on ? '1' : '0');
}

function toast(msg, ok = false) {
  const a = document.getElementById('toast-area');
  const el = document.createElement('div');
  el.className = 'tp';
  el.innerHTML = `${ok ? '✅' : '⚠️'} ${esc(msg)}`;
  a.appendChild(el);
  requestAnimationFrame(() => setTimeout(() => el.classList.add('show'), 10));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 360);
  }, 3200);
}

/* ──────────────────────────────────────────────
   Data Fetching & Smart Cache
────────────────────────────────────────────── */
function sortObjectKeys(obj) {
  if (typeof obj !== 'object' || obj === null) return obj;
  if (Array.isArray(obj)) return obj.map(sortObjectKeys);
  return Object.keys(obj).sort().reduce((result, key) => {
    result[key] = sortObjectKeys(obj[key]);
    return result;
  }, {});
}

async function fetchProducts(isBackground = false) {
  if (isFetchingProducts) return;
  isFetchingProducts = true;
  try {
    await _runFetchProducts(isBackground);
  } finally {
    isFetchingProducts = false;
  }
}

async function _runFetchProducts(isBackground = false) {
  const cache = safeGet(CACHE_KEY);
  let hasOldData = false;
  let cachedDataObj = null;
  let cachedProductsStr = "";
  let cachedSlidersStr = "";
  let cachedVersion = null;
  let cachedTimestamp = 0;

  const VERSION_CHECK_INTERVAL = 2 * 60 * 1000;   // 2 min: 1-read meta/catalog check
  const FALLBACK_FULL_INTERVAL = 15 * 60 * 1000;  // 15 min: fallback if meta/catalog not set yet

  const renderInitialData = (preserveLimit = false) => {
    const currentSearch = document.getElementById('searchBar').value.toLowerCase().trim();
    if (currentSearch) {
      applyFilter(currentSearch, false, preserveLimit);
    } else {
      const activeTab = document.querySelector('.chip.on');
      const brand = activeTab ? activeTab.id.replace('tab-', '') : 'all';
      applyFilter(brand, true, preserveLimit);
    }
  };

  // 1. Load cache immediately for instant rendering
  if (cache) {
    try {
      const parsed = JSON.parse(cache);
      const now = Date.now();

      if (parsed && Array.isArray(parsed.products) && parsed.products.length > 0) {
        cachedDataObj = parsed;
        allProducts = parsed.products;
        cachedProductsStr = JSON.stringify(sortObjectKeys(parsed.products));
        cachedVersion = parsed.catalogVersion ? String(parsed.catalogVersion) : null;
        cachedTimestamp = Number(parsed.timestamp) || 0;
        hasLoadedOnce = true;

        const cachedSliders = Array.isArray(parsed.sliders) ? parsed.sliders : [];
        cachedSlidersStr = JSON.stringify(sortObjectKeys(cachedSliders));
        if (!isBackground) {
          renderSliders(cachedSliders);
          renderInitialData();
          syncRouteFromHash(true);
        }
        hasOldData = true;

        const missingActiveInCache = Boolean(activeProductId && !findProductById(activeProductId));
        if (cachedTimestamp && (now - cachedTimestamp < VERSION_CHECK_INTERVAL) && !missingActiveInCache) {
          return;
        }
      }
    } catch (e) { console.error('Cache read error', e); }
  }

  try {
    const { db, collection, doc, getDoc, getDocs } = await getFirestoreClient();

    const missingActiveInCache = Boolean(activeProductId && !findProductById(activeProductId));
    let remoteVersion = null;

    // 2. Smart 1-read version check (meta/catalog) to save 90%+ Firestore reads
    try {
      const metaSnap = await getDoc(doc(db, "meta", "catalog"));
      if (metaSnap.exists()) {
        const metaData = metaSnap.data();
        if (metaData && metaData.updatedAt !== undefined && metaData.updatedAt !== null) {
          remoteVersion = String(metaData.updatedAt);
        }
      }
    } catch (metaErr) {
      // Meta collection not readable/created yet -> fall back cleanly
    }

    if (hasOldData && !missingActiveInCache) {
      if (remoteVersion && cachedVersion && remoteVersion === cachedVersion) {
        // Catalog unchanged -> 0 product reads needed!
        safeSet(CACHE_KEY, JSON.stringify({
          timestamp: Date.now(),
          catalogVersion: remoteVersion,
          products: cachedDataObj.products,
          sliders: Array.isArray(cachedDataObj.sliders) ? cachedDataObj.sliders : []
        }));
        return;
      }
      if (!remoteVersion && cachedTimestamp && (Date.now() - cachedTimestamp < FALLBACK_FULL_INTERVAL)) {
        // meta/catalog not set up yet -> limit full reads to once per 15 min
        return;
      }
    }

    // 3. Full fetch only when cache is empty, version changed, or direct link missing
    const prodSnapshot = await getDocs(collection(db, "products"));
    const newProducts = [];
    prodSnapshot.forEach((d) => {
      newProducts.push({ ...d.data(), id: d.id });
    });

    newProducts.sort((a, b) => {
      const parseOrder = (v) => (v !== undefined && v !== null && v !== '' && !isNaN(Number(v))) ? Number(v) : 99999;
      const orderA = parseOrder(a.order);
      const orderB = parseOrder(b.order);
      if (orderA !== orderB) return orderA - orderB;

      const getTime = (t) => t ? (t.seconds ? t.seconds * 1000 : new Date(t).getTime() || 0) : 0;
      const timeA = getTime(a.createdAt);
      const timeB = getTime(b.createdAt);
      if (timeA !== timeB) return timeB - timeA;

      return String(a.title || '').localeCompare(String(b.title || ''));
    });

    const sliderSnapshot = await getDocs(collection(db, "sliders"));
    const newSliders = [];
    sliderSnapshot.forEach((d) => { newSliders.push({ ...d.data(), id: d.id }); });

    newSliders.sort((a, b) => {
      const parseOrder = (v) => (v !== undefined && v !== null && v !== '' && !isNaN(Number(v))) ? Number(v) : 99999;
      const oA = parseOrder(a.order), oB = parseOrder(b.order);
      if (oA !== oB) return oA - oB;
      const getTime = (t) => t ? (t.seconds ? t.seconds * 1000 : new Date(t).getTime() || 0) : 0;
      const tA = getTime(a.createdAt), tB = getTime(b.createdAt);
      if (tA !== tB) return tB - tA;
      return String(a.id || '').localeCompare(String(b.id || ''));
    });

    hasLoadedOnce = true;
    hasSyncedFromServer = true;

    const plainProducts = JSON.parse(JSON.stringify(newProducts));
    const plainSliders = JSON.parse(JSON.stringify(newSliders));
    const newProductsStr = JSON.stringify(sortObjectKeys(plainProducts));
    const newSlidersStr = JSON.stringify(sortObjectKeys(plainSliders));

    if (newProducts.length > 0) {
      if (newProductsStr !== cachedProductsStr || newSlidersStr !== cachedSlidersStr) {
        safeSet(CACHE_KEY, JSON.stringify({
          timestamp: Date.now(),
          catalogVersion: remoteVersion,
          products: newProducts,
          sliders: newSliders
        }));

        allProducts = newProducts;
        if (newSlidersStr !== cachedSlidersStr) {
          renderSliders(newSliders);
        }
        renderInitialData(isBackground);

        if (activeProductId) {
          const updated = findProductById(activeProductId);
          if (updated) {
            if (isBackground && activeProduct) {
              updateActiveProductMeta(updated);
            } else {
              renderProductView(updated);
            }
          } else {
            showProductNotFound();
          }
        }

        if (hasOldData) {
          toast('Products and prices have been updated.', true);
        }
      } else {
        safeSet(CACHE_KEY, JSON.stringify({
          timestamp: Date.now(),
          catalogVersion: remoteVersion,
          products: newProducts,
          sliders: newSliders
        }));

        // Resolve direct product links that were waiting on server confirmation
        if (activeProductId && !activeProduct) {
          const found = findProductById(activeProductId);
          if (found) renderProductView(found);
          else showProductNotFound();
        }
      }
    } else {
      allProducts = [];
      safeSet(CACHE_KEY, JSON.stringify({
        timestamp: Date.now(),
        catalogVersion: remoteVersion,
        products: [],
        sliders: newSliders
      }));
      renderSliders(newSliders);
      renderInitialData();
      if (activeProductId) showProductNotFound();
    }
  } catch (e) {
    console.error('Firebase Error:', e);
    hasLoadedOnce = true;
    if (!hasOldData) {
      renderSliders([]);
      document.getElementById('productGrid').innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 60px 20px;">
          <div style="font-size: 40px; margin-bottom: 12px;">📶</div>
          <h3 style="margin-bottom: 8px; color: var(--c-text);">Connection Failed</h3>
          <p style="color: var(--c-muted); font-size: 14px;">
            Unable to load products. Please try again.<br>
            <button type="button" onclick="window.location.reload()" style="margin-top: 16px; padding: 8px 16px; border-radius: 50px; background: var(--c-surf2); border: 1px solid var(--c-border); cursor: pointer; color:var(--c-text);">Try Again</button>
          </p>
        </div>`;
    }
    if (activeProductId && !activeProduct) {
      showProductError();
    }
  }
}

let sliderInitTimer = null;

function renderSliders(slidersData) {
  const track = document.getElementById('sliderTrack');
  if (!track) return;

  clearInterval(globalSliderInterval);
  clearTimeout(sliderInitTimer);
  if (sliderAbortController) {
    sliderAbortController.abort();
    sliderAbortController = null;
  }

  while (track.firstChild) track.removeChild(track.firstChild);
  const dotsContainer = document.getElementById('sliderDots');
  const prevBtn = document.getElementById('sliderPrev');
  const nextBtn = document.getElementById('sliderNext');
  if (dotsContainer) {
    dotsContainer.innerHTML = '';
    dotsContainer.hidden = true;
  }
  if (prevBtn) prevBtn.hidden = true;
  if (nextBtn) nextBtn.hidden = true;

  track.style.transition = 'none';
  track.style.transform = 'translateX(0%)';

  const list = Array.isArray(slidersData) ? slidersData : [];
  if (list.length === 0) {
    hasSliders = false;
    syncHeroVisibility(false);
    return;
  }

  hasSliders = true;
  const searchVal = document.getElementById('searchBar') ? document.getElementById('searchBar').value.trim() : '';
  syncHeroVisibility(!searchVal);

  list.forEach((slide, index) => {
    const desktopImg = slide.desktop ? esc(optImg(slide.desktop, 1600)) : fallbackImg;
    const mobileImg = slide.mobile ? esc(optImg(slide.mobile, 800)) : (slide.desktop ? esc(optImg(slide.desktop, 800)) : fallbackImg);

    const picture = document.createElement('picture');
    picture.className = 'slide';
    picture.innerHTML = `
      <source media="(min-width: 1024px)" srcset="${desktopImg}">
      <img src="${mobileImg}" alt="Promo ${index + 1}" decoding="async" fetchpriority="${index === 0 ? 'high' : 'auto'}" width="800" height="450" draggable="false">
    `;
    track.appendChild(picture);
  });

  sliderInitTimer = setTimeout(() => { initSlider(); }, 50);
}

/* ──────────────────────────────────────────────
   Front Page Grid (Main Photo, Name, Price ONLY)
────────────────────────────────────────────── */
function createProductCard(item, loadMode = 'lazy') {
  const id = String(item.id || '');
  const title = esc(item.title);
  const price = esc(item.price);
  const imgs = getProductImages(item);
  const thumbImgSrc = esc(optImg(imgs[0], 500));

  const el = document.createElement('a');
  el.className = 'prd-card';
  el.href = `#product/${encodeURIComponent(id)}`;
  el.dataset.id = id;
  el.setAttribute('aria-label', `${item.title || 'Product'} - ${item.price || ''}`);

  el.innerHTML = `
    <div class="card-thumb">
      <img loading="${loadMode}" decoding="async" src="${thumbImgSrc}" alt="${title}" width="300" height="300"
        onerror="this.onerror=null; this.src='${fallbackImg}';">
    </div>
    <div class="card-body">
      <div class="card-name">${title}</div>
      <div class="card-price">${price}</div>
    </div>`;
  return el;
}

function syncActiveChip(targetEl) {
  document.querySelectorAll('.chip').forEach(c => {
    const isSelected = Boolean(targetEl && c === targetEl);
    c.classList.toggle('on', isSelected);
    c.setAttribute('aria-selected', isSelected ? 'true' : 'false');
  });
}

function setTab(brand, el) {
  document.getElementById('searchBar').value = '';
  document.getElementById('clearBtn').style.display = 'none';

  syncHeroVisibility(true);
  syncActiveChip(el);

  applyFilter(brand, true);
}

function applyFilter(q, isBrand, preserveLimit = false) {
  const safeQ = String(q || '').toLowerCase();
  const cleanQ = safeQ.replace(/\s+/g, '');

  filteredProducts = allProducts.filter(item => {
    const brandStr = String(item.brand || '').toLowerCase().trim();
    const titleStr = String(item.title || '').toLowerCase();
    const titleNoSpace = titleStr.replace(/\s+/g, '');

    if (isBrand) {
      return safeQ === 'all' || brandStr === safeQ;
    }
    return titleNoSpace.includes(cleanQ) || brandStr.includes(safeQ);
  });

  if (!preserveLimit) displayLimit = PER_PAGE;
  renderGrid(false);
}

function renderGrid(appendOnly = false) {
  const g = document.getElementById('productGrid');
  if (!appendOnly) g.innerHTML = '';

  const fragment = document.createDocumentFragment();
  const startIndex = appendOnly ? displayLimit - PER_PAGE : 0;
  const itemsToShow = filteredProducts.slice(startIndex, displayLimit);

  itemsToShow.forEach((item, idx) => {
    const loadMode = (!appendOnly && idx < 4) ? 'eager' : 'lazy';
    fragment.appendChild(createProductCard(item, loadMode));
  });

  g.appendChild(fragment);

  document.getElementById('lm-wrap').style.display = filteredProducts.length > displayLimit ? 'block' : 'none';
  document.getElementById('emptyState').style.display = filteredProducts.length === 0 ? 'block' : 'none';
  const cnt = document.getElementById('prod-count');
  cnt.textContent = filteredProducts.length ? `Showing ${Math.min(displayLimit, filteredProducts.length)} of ${filteredProducts.length}` : '';
}

function loadMore() {
  displayLimit += PER_PAGE;
  renderGrid(true);
}

const scrollObserver = ('IntersectionObserver' in window)
  ? new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && !document.body.classList.contains('in-product')) {
        if (filteredProducts.length > displayLimit) loadMore();
      }
    }, { rootMargin: "150px" })
  : null;

function debounceSearch() {
  clearTimeout(searchTimeout);
  searchTimeout = setTimeout(() => { onSearch(); }, 350);
}

function onSearch() {
  const q = document.getElementById('searchBar').value.toLowerCase().trim();
  document.getElementById('clearBtn').style.display = q ? 'block' : 'none';

  if (!q) {
    if (activeProductId) return;
    clearSearch();
    return;
  }

  // If user searches while on the second page, jump straight back to catalog view
  if (activeProductId) {
    try { history.replaceState({ page: 'catalog' }, '', getCatalogUrl()); } catch (e) { window.location.hash = ''; }
    showCatalogView(false);
  }

  syncHeroVisibility(false);
  syncActiveChip(null);

  applyFilter(q, false);
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function resetHome() {
  clearTimeout(searchTimeout);
  const searchInput = document.getElementById('searchBar');
  if (searchInput) searchInput.value = '';
  const clearBtn = document.getElementById('clearBtn');
  if (clearBtn) clearBtn.style.display = 'none';
  syncHeroVisibility(true);
  syncActiveChip(document.getElementById('tab-all'));
  applyFilter('all', true);

  if (activeProductId) {
    try { history.replaceState({ page: 'catalog' }, '', getCatalogUrl()); } catch (e) { window.location.hash = ''; }
    showCatalogView(false);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function clearSearch() {
  clearTimeout(searchTimeout);
  if (activeProductId) catalogScrollY = 0;
  const searchInput = document.getElementById('searchBar');
  searchInput.value = '';
  document.getElementById('clearBtn').style.display = 'none';

  syncHeroVisibility(true);

  const activeTab = document.querySelector('.chip.on');
  if (activeTab) {
    const brand = activeTab.id.replace('tab-', '');
    applyFilter(brand, true);
  } else {
    syncActiveChip(document.getElementById('tab-all'));
    applyFilter('all', true);
  }
}

/* ──────────────────────────────────────────────
   Second Page Routing & Product Detail View
────────────────────────────────────────────── */
function navigateToProduct(id) {
  if (!id) return;
  if (!activeProductId) {
    catalogScrollY = window.scrollY;
  }
  history.pushState(
    { page: 'product', id, hasCatalogBack: true },
    '',
    `#product/${encodeURIComponent(id)}`
  );
  openProductById(id);
}

function goBackToCatalog() {
  if (history.state && history.state.hasCatalogBack) {
    history.back();
  } else {
    try { history.replaceState({ page: 'catalog' }, '', getCatalogUrl()); } catch (e) { window.location.hash = ''; }
    showCatalogView(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}

function syncRouteFromHash(skipIfMissing = false) {
  const pid = getProductIdFromHash();
  if (pid) {
    if (pid === activeProductId && (activeProduct || productNotFoundState === 'notfound')) {
      return;
    }
    const item = findProductById(pid);
    if (item) {
      openProductById(pid);
    } else if (hasSyncedFromServer && !skipIfMissing) {
      showProductNotFound();
    } else {
      showProductLoading(pid);
      if (!skipIfMissing && !isFetchingProducts) {
        fetchProducts(false);
      }
    }
  } else if (activeProductId) {
    showCatalogView(true);
  }
}

function showCatalogView(restoreScroll = true) {
  productNotFoundState = 'none';
  activeProductId = null;
  activeProduct = null;
  currentGalleryImages = [];
  currentGalleryIdx = 0;

  document.body.classList.remove('in-product');
  document.title = DEFAULT_TITLE;

  document.getElementById('product-view').hidden = true;
  document.getElementById('pd-sticky-bar').hidden = true;
  document.getElementById('catalog-view').hidden = false;

  if (restoreScroll) {
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: catalogScrollY, behavior: 'instant' });
    });
  }
}

function showProductLoading(id) {
  productNotFoundState = 'none';
  activeProductId = id;
  activeProduct = null;
  document.body.classList.add('in-product');

  document.getElementById('catalog-view').hidden = true;
  document.getElementById('product-view').hidden = false;
  document.getElementById('pd-loading').hidden = false;
  document.getElementById('pd-notfound').hidden = true;
  document.getElementById('pd-content').hidden = true;
  document.getElementById('pd-sticky-bar').hidden = true;
  document.getElementById('pd-share-btn').hidden = true;
  document.getElementById('pd-breadcrumb').textContent = '';

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showProductNotFound() {
  productNotFoundState = 'notfound';
  document.body.classList.add('in-product');
  document.title = `Not Found | ${DEFAULT_TITLE}`;

  const nf = document.getElementById('pd-notfound');
  nf.innerHTML = `
    <div class="ico">📦</div>
    <h3>Product Not Found</h3>
    <p>This item may have been removed or the link is incorrect.</p>
    <button type="button" class="btn-primary" onclick="goBackToCatalog()">Back to Products</button>`;

  document.getElementById('catalog-view').hidden = true;
  document.getElementById('product-view').hidden = false;
  document.getElementById('pd-loading').hidden = true;
  nf.hidden = false;
  document.getElementById('pd-content').hidden = true;
  document.getElementById('pd-sticky-bar').hidden = true;
  document.getElementById('pd-share-btn').hidden = true;
  document.getElementById('pd-breadcrumb').textContent = '';

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function showProductError() {
  productNotFoundState = 'error';
  document.body.classList.add('in-product');
  document.title = `Connection Failed | ${DEFAULT_TITLE}`;

  const nf = document.getElementById('pd-notfound');
  nf.innerHTML = `
    <div class="ico">📶</div>
    <h3>Connection Failed</h3>
    <p>Unable to load this product. Please check your internet connection and try again.</p>
    <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
      <button type="button" class="btn-primary" onclick="retryActiveProduct()">Try Again</button>
      <button type="button" class="btn-secondary" style="width:auto; margin-top:0; padding:12px 24px; border-radius:50px;" onclick="goBackToCatalog()">Back to Products</button>
    </div>`;

  document.getElementById('catalog-view').hidden = true;
  document.getElementById('product-view').hidden = false;
  document.getElementById('pd-loading').hidden = true;
  nf.hidden = false;
  document.getElementById('pd-content').hidden = true;
  document.getElementById('pd-sticky-bar').hidden = true;
  document.getElementById('pd-share-btn').hidden = true;
  document.getElementById('pd-breadcrumb').textContent = '';

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function retryActiveProduct() {
  if (!activeProductId) return;
  showProductLoading(activeProductId);
  fetchProducts(false);
}

function openProductById(id) {
  const item = findProductById(id);
  if (!item) {
    if (hasSyncedFromServer) showProductNotFound();
    else {
      showProductLoading(id);
      if (!isFetchingProducts) fetchProducts(false);
    }
    return;
  }
  activeProductId = id;
  activeProduct = item;
  renderProductView(item);

  if (typeof gtag === 'function') {
    gtag('event', 'view_item', {
      item_id: String(item.id || ''),
      item_name: String(item.title || '')
    });
  }
}

function applyStockDisplay(stockQty) {
  const wrap = document.getElementById('pd-stock-wrap');
  const badge = document.getElementById('pd-stock-badge');
  const textEl = document.getElementById('pd-stock-text');
  const stickyStock = document.getElementById('pd-sticky-stock');
  const orderLabel = document.getElementById('pd-order-label');
  const stickyCta = document.getElementById('pd-sticky-cta');

  badge.classList.remove('is-low', 'is-out');
  stickyStock.classList.remove('is-low', 'is-out');

  if (stockQty === null) {
    wrap.hidden = true;
    stickyStock.hidden = true;
    orderLabel.textContent = 'Order via';
    stickyCta.textContent = 'Order Now';
    return;
  }

  wrap.hidden = false;
  stickyStock.hidden = false;

  if (stockQty === 0) {
    badge.classList.add('is-out');
    stickyStock.classList.add('is-out');
    textEl.textContent = 'Out of Stock';
    stickyStock.textContent = 'Out of Stock';
    orderLabel.textContent = 'Inquire via';
    stickyCta.textContent = 'Inquire';
  } else if (stockQty <= 5) {
    badge.classList.add('is-low');
    stickyStock.classList.add('is-low');
    textEl.textContent = `In Stock: ${stockQty}`;
    stickyStock.textContent = `In Stock: ${stockQty}`;
    orderLabel.textContent = 'Order via';
    stickyCta.textContent = 'Order Now';
  } else {
    textEl.textContent = `In Stock: ${stockQty}`;
    stickyStock.textContent = `In Stock: ${stockQty}`;
    orderLabel.textContent = 'Order via';
    stickyCta.textContent = 'Order Now';
  }
}

function renderProductDetailsCard(item) {
  const detailsCard = document.getElementById('pd-details-card');
  const specsEl = document.getElementById('pd-specs');
  const descEl = document.getElementById('pd-desc');

  let hasSpecs = false;
  specsEl.innerHTML = '';
  if (item.specs && typeof item.specs === 'object' && !Array.isArray(item.specs)) {
    const entries = Object.entries(item.specs).filter(([k, v]) => String(k).trim() && v !== undefined && v !== null && String(v).trim() !== '');
    if (entries.length > 0) {
      hasSpecs = true;
      specsEl.innerHTML = entries.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
    }
  }
  specsEl.hidden = !hasSpecs;

  const descText = (item.desc || '').toString().trim();
  const hasDesc = Boolean(descText);
  descEl.textContent = descText;
  descEl.hidden = !hasDesc;

  detailsCard.hidden = !hasSpecs && !hasDesc;
}

function updateActiveProductMeta(item) {
  activeProduct = item;
  const catLabel = getCategoryLabel(item.brand);
  const stockQty = getProductStock(item);
  const nextImages = getProductImages(item);

  document.title = `${item.title || 'Product'} | ${DEFAULT_TITLE}`;
  document.getElementById('pd-breadcrumb').textContent = catLabel;
  document.getElementById('pd-cat').textContent = catLabel;
  document.getElementById('pd-title').textContent = item.title || '';
  document.getElementById('pd-price').textContent = item.price || '';
  document.getElementById('pd-sticky-price').textContent = item.price || '';
  applyStockDisplay(stockQty);
  renderProductDetailsCard(item);

  if (JSON.stringify(nextImages) !== JSON.stringify(currentGalleryImages)) {
    renderProductGallery(nextImages, item.title || 'Product');
  }
  renderRelatedProducts(item);
}

function renderProductView(item) {
  productNotFoundState = 'none';
  const catLabel = getCategoryLabel(item.brand);
  const stockQty = getProductStock(item);
  const images = getProductImages(item);

  document.body.classList.add('in-product');
  document.title = `${item.title || 'Product'} | ${DEFAULT_TITLE}`;

  document.getElementById('catalog-view').hidden = true;
  document.getElementById('product-view').hidden = false;
  document.getElementById('pd-loading').hidden = true;
  document.getElementById('pd-notfound').hidden = true;
  document.getElementById('pd-content').hidden = false;
  document.getElementById('pd-sticky-bar').hidden = false;
  document.getElementById('pd-share-btn').hidden = false;

  document.getElementById('pd-breadcrumb').textContent = catLabel;
  document.getElementById('pd-cat').textContent = catLabel;
  document.getElementById('pd-title').textContent = item.title || '';
  document.getElementById('pd-price').textContent = item.price || '';
  document.getElementById('pd-sticky-price').textContent = item.price || '';

  applyStockDisplay(stockQty);
  renderProductDetailsCard(item);

  // Render Multi-Image Gallery
  renderProductGallery(images, item.title || 'Product');

  // Render Related Products (same category, max 4)
  renderRelatedProducts(item);

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function renderProductGallery(images, titleText) {
  currentGalleryImages = images;
  currentGalleryIdx = 0;

  const carousel = document.getElementById('pd-carousel');
  const thumbs = document.getElementById('pd-thumbs');
  const prevBtn = document.getElementById('pd-gal-prev');
  const nextBtn = document.getElementById('pd-gal-next');
  const counter = document.getElementById('pd-gal-counter');

  carousel.innerHTML = '';
  thumbs.innerHTML = '';

  const multi = images.length > 1;
  prevBtn.hidden = !multi;
  nextBtn.hidden = !multi;
  counter.hidden = !multi;
  thumbs.hidden = !multi;

  images.forEach((rawUrl, idx) => {
    const mainSrc = esc(optImg(rawUrl, 900));
    const loadMode = idx === 0 ? 'eager' : 'lazy';
    const prio = idx === 0 ? 'high' : 'auto';

    const slide = document.createElement('div');
    slide.className = 'pd-car-slide';
    slide.innerHTML = `<img src="${mainSrc}" alt="${esc(titleText)} - photo ${idx + 1}" loading="${loadMode}" decoding="async" fetchpriority="${prio}" width="700" height="700" onerror="this.onerror=null; this.src='${fallbackImg}';">`;
    slide.addEventListener('click', () => openGalleryLightbox(idx));
    carousel.appendChild(slide);

    if (multi) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.className = 'pd-thumb-btn' + (idx === 0 ? ' active' : '');
      tb.setAttribute('aria-label', `Show photo ${idx + 1}`);
      tb.innerHTML = `<img src="${esc(optImg(rawUrl, 160))}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null; this.src='${fallbackImg}';">`;
      tb.addEventListener('click', () => goToGalleryIndex(idx, true));
      thumbs.appendChild(tb);
    }
  });

  carousel.scrollLeft = 0;
  updateGalleryUI(0);
}

function goToGalleryIndex(idx, smooth = true) {
  const carousel = document.getElementById('pd-carousel');
  if (!carousel || currentGalleryImages.length === 0) return;
  const target = (idx + currentGalleryImages.length) % currentGalleryImages.length;
  const targetLeft = target * carousel.clientWidth;
  if (smooth) {
    carousel.scrollTo({ left: targetLeft, behavior: 'smooth' });
  } else {
    const prevBehavior = carousel.style.scrollBehavior;
    carousel.style.scrollBehavior = 'auto';
    carousel.scrollLeft = targetLeft;
    carousel.style.scrollBehavior = prevBehavior;
  }
  updateGalleryUI(target);
}

function stepProductGallery(delta) {
  goToGalleryIndex(currentGalleryIdx + delta, true);
}

function updateGalleryUI(idx) {
  currentGalleryIdx = idx;
  const counter = document.getElementById('pd-gal-counter');
  if (counter && currentGalleryImages.length > 1) {
    counter.textContent = `${idx + 1} / ${currentGalleryImages.length}`;
  }
  const thumbsEl = document.getElementById('pd-thumbs');
  const thumbBtns = document.querySelectorAll('#pd-thumbs .pd-thumb-btn');
  thumbBtns.forEach((btn, i) => {
    const active = i === idx;
    btn.classList.toggle('active', active);
    if (active && thumbsEl && thumbsEl.scrollWidth > thumbsEl.clientWidth) {
      const left = btn.offsetLeft - (thumbsEl.clientWidth - btn.offsetWidth) / 2;
      thumbsEl.scrollTo({ left: Math.max(0, left), behavior: 'smooth' });
    }
  });
}

function renderRelatedProducts(currentItem) {
  const section = document.getElementById('pd-related');
  const grid = document.getElementById('pd-related-grid');
  grid.innerHTML = '';

  const curBrand = String(currentItem.brand || '').toLowerCase().trim();
  const related = allProducts
    .filter(p => String(p.id || '') !== String(currentItem.id || '') && String(p.brand || '').toLowerCase().trim() === curBrand)
    .slice(0, 4);

  if (related.length === 0) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  const frag = document.createDocumentFragment();
  related.forEach(item => frag.appendChild(createProductCard(item, 'lazy')));
  grid.appendChild(frag);
}

async function shareCurrentProduct() {
  if (!activeProduct) return;
  const url = buildProductUrl(activeProduct.id);
  const title = String(activeProduct.title || DEFAULT_TITLE);
  const text = `${title}${activeProduct.price ? ' — ' + activeProduct.price : ''}`;

  if (navigator.share) {
    try {
      await navigator.share({ title, text, url });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    toast('Product link copied!', true);
  } catch (e) {
    window.prompt('Copy this product link:', url);
  }
}

function orderCurrentProduct(platform) {
  if (!activeProduct) return;
  orderProd = activeProduct.title || '';
  orderStock = getProductStock(activeProduct);
  orderProductUrl = buildProductUrl(activeProduct.id);
  doPlatform(platform);
}

function openCurrentContact() {
  if (!activeProduct) return;
  openContact(activeProduct.title || '', getProductStock(activeProduct), buildProductUrl(activeProduct.id));
}

/* ──────────────────────────────────────────────
   Modals & Gallery Lightbox
────────────────────────────────────────────── */
let lastModalTriggerEl = null;

function restoreModalFocus() {
  const target = lastModalTriggerEl;
  lastModalTriggerEl = null;
  if (target && typeof target.focus === 'function' && document.contains(target)) {
    try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
  }
}

function openMod(id) {
  const currentlyOpen = document.querySelector('.modal.open');
  if (currentlyOpen) {
    currentlyOpen.classList.remove('open');
    history.replaceState({ modal: id, prevState: history.state ? history.state.prevState : null }, '', window.location.href);
  } else {
    lastModalTriggerEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    history.pushState({ modal: id, prevState: history.state }, '', window.location.href);
  }
  const modalEl = document.getElementById(id);
  modalEl.classList.add('open');
  document.body.classList.add('locked');

  setTimeout(() => {
    if (!modalEl.classList.contains('open')) return;
    if (id === 'track-modal') {
      const trackInp = document.getElementById('trackInp');
      if (trackInp) { trackInp.focus(); return; }
    }
    const focusTarget = modalEl.querySelector('.modal-x, .img-close-btn, button, input, a[href]');
    if (focusTarget && typeof focusTarget.focus === 'function') {
      try { focusTarget.focus({ preventScroll: true }); } catch (e) { focusTarget.focus(); }
    }
  }, 80);
}

function closeMod(id) {
  const el = document.getElementById(id);
  if (!el || !el.classList.contains('open')) return;
  el.classList.remove('open');
  document.body.classList.remove('locked');
  if (history.state && history.state.modal === id) {
    history.back();
  }
  cleanupModalSideEffects(id);
  restoreModalFocus();
}

function cleanupModalSideEffects(id) {
  if (id === 'track-modal') {
    const trackInput = document.getElementById('trackInp');
    if (trackInput) trackInput.value = '';
  }
  if (id === 'img-modal') {
    imgLoadToken++;
    setTimeout(() => {
      const el = document.getElementById('img-modal');
      if (el && !el.classList.contains('open')) {
        const imgEl = document.getElementById('modal-img');
        if (imgEl) {
          imgEl.removeAttribute('src');
          imgEl.style.width = '';
          imgEl.style.height = '';
        }
      }
    }, 260);
  }
}

window.addEventListener('popstate', () => {
  const openModals = document.querySelectorAll('.modal.open');
  if (openModals.length > 0) {
    openModals.forEach(m => {
      m.classList.remove('open');
      cleanupModalSideEffects(m.id);
    });
    document.body.classList.remove('locked');
    restoreModalFocus();
    return;
  }
  syncRouteFromHash(false);
});

document.addEventListener('keydown', (e) => {
  const openModal = document.querySelector('.modal.open');
  if (e.key === 'Escape') {
    if (openModal) closeMod(openModal.id);
    return;
  }
  if (openModal && openModal.id === 'img-modal' && currentGalleryImages.length > 1) {
    if (e.key === 'ArrowRight') stepLightbox(1);
    else if (e.key === 'ArrowLeft') stepLightbox(-1);
  }
});

let imgLoadToken = 0;

function openGalleryLightbox(index) {
  if (!currentGalleryImages.length) return;
  const idx = (index + currentGalleryImages.length) % currentGalleryImages.length;
  currentGalleryIdx = idx;

  const slides = document.querySelectorAll('#pd-carousel .pd-car-slide img');
  const slideImg = slides[idx] || null;
  const rawUrl = currentGalleryImages[idx];
  const instantSrc = (slideImg && slideImg.currentSrc) ? slideImg.currentSrc : optImg(rawUrl, 900);
  const hdSrc = optImg(rawUrl, 1400);

  const prevBtn = document.getElementById('imgPrevBtn');
  const nextBtn = document.getElementById('imgNextBtn');
  const counter = document.getElementById('imgCounter');
  const multi = currentGalleryImages.length > 1;
  prevBtn.hidden = !multi;
  nextBtn.hidden = !multi;
  counter.hidden = !multi;
  if (multi) counter.textContent = `${idx + 1} / ${currentGalleryImages.length}`;

  showLightboxImage(hdSrc, instantSrc, slideImg, !document.getElementById('img-modal').classList.contains('open'));
}

function stepLightbox(delta) {
  if (currentGalleryImages.length <= 1) return;
  const nextIdx = (currentGalleryIdx + delta + currentGalleryImages.length) % currentGalleryImages.length;
  openGalleryLightbox(nextIdx);
  // Keep product-view carousel synced quietly behind lightbox
  goToGalleryIndex(nextIdx, false);
}

function showLightboxImage(hdSrc, instantSrc, sourceEl, shouldOpenModal) {
  const imgEl = document.getElementById('modal-img');
  const token = ++imgLoadToken;

  if (sourceEl && sourceEl.naturalWidth && sourceEl.naturalHeight) {
    const ratio = sourceEl.naturalWidth / sourceEl.naturalHeight;
    const maxW = Math.min(window.innerWidth * 0.92, 720);
    const maxH = Math.max(200, window.innerHeight - 150);
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    imgEl.style.width = `${Math.round(w)}px`;
    imgEl.style.height = `${Math.round(h)}px`;
  } else {
    imgEl.style.width = '';
    imgEl.style.height = '';
  }

  imgEl.onerror = () => { imgEl.onerror = null; imgEl.src = fallbackImg; };
  imgEl.src = instantSrc || fallbackImg;

  if (shouldOpenModal) {
    requestAnimationFrame(() => {
      if (token === imgLoadToken) openMod('img-modal');
    });
  }

  if (hdSrc && hdSrc !== instantSrc && !hdSrc.startsWith('data:')) {
    const preloader = new Image();
    preloader.decoding = 'async';
    const applyHd = () => {
      if (token !== imgLoadToken) return;
      const modal = document.getElementById('img-modal');
      if (modal && modal.classList.contains('open')) {
        imgEl.src = hdSrc;
      }
    };
    preloader.onload = () => {
      if (typeof preloader.decode === 'function') {
        preloader.decode().then(applyHd).catch(applyHd);
      } else {
        applyHd();
      }
    };
    preloader.src = hdSrc;
  }
}

function openContact(title, stockQty = null, productUrl = '') {
  orderProd = title || '';
  orderStock = stockQty;
  orderProductUrl = productUrl || '';

  const titleEl = document.getElementById('contact-modal-title');
  const descEl = document.getElementById('contact-modal-desc');
  if (stockQty === 0) {
    titleEl.textContent = 'Check Availability';
    descEl.textContent = 'Currently out of stock — contact us to ask when it is available';
  } else {
    titleEl.textContent = 'Place Your Order';
    descEl.textContent = 'Choose a platform to reach us instantly';
  }
  openMod('contact-modal');
}

function doPlatform(p) {
  let textMsg;
  if (orderProd && orderStock === 0) {
    textMsg = `Hi, I want to check availability for: ${orderProd}`;
  } else if (orderProd) {
    textMsg = `Hi, I want to inquire about: ${orderProd}`;
  } else {
    textMsg = 'Hi, I would like to inquire about your products.';
  }
  if (orderProductUrl) textMsg += `\n${orderProductUrl}`;

  if (p === 'messenger') {
    if (orderProd && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(textMsg).then(() => {
        toast('Product details copied for Messenger!', true);
      }).catch(() => {});
    }
    window.open('https://m.me/gizmomdy73?text=' + encodeURIComponent(textMsg), '_blank', 'noopener,noreferrer');
  } else if (p === 'telegram') {
    window.open('https://t.me/GizmoMDY1?text=' + encodeURIComponent(textMsg), '_blank', 'noopener,noreferrer');
  }
  closeMod('contact-modal');
}

/* ──────────────────────────────────────────────
   Order Tracking
────────────────────────────────────────────── */
async function doTrack() {
  const raw = document.getElementById('trackInp').value.trim();
  const clean = normalizePhone(raw);

  if (!clean || clean.length < 8) {
    toast('ဖုန်းနံပါတ် မှန်ကန်မှုမရှိပါ။ ပြန်လည်စစ်ဆေးပေးပါ။');
    return;
  }

  if (!navigator.onLine) {
    toast('အင်တာနက် ချိတ်ဆက်မှု မရှိပါ။ Data သို့မဟုတ် Wi-Fi ကို ဖွင့်ပါ။');
    return;
  }

  if (typeof gtag === 'function') gtag('event', 'check_tracking');

  const trackBtn = document.querySelector('#track-modal .btn-primary');
  const originalText = trackBtn.innerText;
  trackBtn.innerText = 'Searching...';
  trackBtn.disabled = true;

  try {
    const { db, doc, getDoc } = await getFirestoreClient();
    let timeoutId;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        const err = new Error('Timeout');
        err.name = 'AbortError';
        reject(err);
      }, 15000);
    });

    let snap;
    try {
      snap = await Promise.race([getDoc(doc(db, 'tracking', clean)), timeoutPromise]);
    } finally {
      clearTimeout(timeoutId);
    }

    if (!snap.exists()) {
      toast('ပါဆယ်စာရင်း မတွေ့ရှိပါ။ ဖုန်းနံပါတ် မှားယွင်းနေနိုင်ပါသည်။');
      return;
    }

    const docData = snap.data() || {};
    const now = Date.now();
    const rawParcels = Array.isArray(docData.parcels) ? docData.parcels : [];
    const rows = rawParcels.filter(p => p && !isParcelExpired(p, now));

    if (!rows.length) {
      toast('ပါဆယ်စာရင်း မတွေ့ရှိပါ။ ဖုန်းနံပါတ် မှားယွင်းနေနိုင်ပါသည်။');
      return;
    }

    rows.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    const maskedPhone = clean.length >= 8
      ? clean.substring(0, 4) + '****' + clean.substring(clean.length - 3)
      : clean;

    document.getElementById('res-name').innerText = docData.name || rows[0].name || 'Customer';
    document.getElementById('res-phone').innerText = maskedPhone;

    document.getElementById('parcels-wrap').innerHTML = rows.map(r => {
      const type = parseParcelOrigin(r);
      const step = parseParcelStep(r);

      const lbl = type === 's' ? 'Singapore' : type === 'c' ? 'China' : 'Thailand';
      const originFlag = optImg(
        type === 's' ? 'https://ik.imagekit.io/pbxb591q4z/FLAG/Singapore.png'
        : type === 'c' ? 'https://ik.imagekit.io/pbxb591q4z/FLAG/China.jpg'
        : 'https://ik.imagekit.io/pbxb591q4z/FLAG/thiland.png', 80
      );

      const dot = (n) => {
        const cls = (n >= 4 && step >= 4) ? 'f' : (step === n) ? 'a' : (step > n) ? 'd' : '';
        const chk = (n >= 4 && step >= 4) ? '✔' : '';
        return `<div class="tl-dot ${cls}">${chk}</div>`;
      };

      const line = (n) => {
        const cls = (step === n) ? 'm' : (step > n) ? 'd' : '';
        return `<div class="tl-line ${cls}"></div>`;
      };

      return `<div class="p-item">
        <div class="p-item-hdr">
          <div><div class="p-title">📦 ${esc(r.product || 'Unknown Product')}</div></div>
          <div class="p-date">📅 ${esc((r.date || '').toString().split('T')[0] || 'N/A')}</div>
        </div>
        <div class="tl-row">
          <div class="tl-col">
            <img class="tl-flag" src="${originFlag}" alt="${esc(lbl)}" loading="lazy">
            <div class="tl-mid">${dot(1)}${line(1)}</div>
            <div class="tl-lbl">${esc(lbl)}</div>
          </div>
          <div class="tl-col">
            <img class="tl-flag" src="https://ik.imagekit.io/pbxb591q4z/FLAG/Watehouse%20logo.png?tr=w-80,f-auto,q-80" alt="Warehouse" loading="lazy">
            <div class="tl-mid">${dot(2)}${line(2)}</div>
            <div class="tl-lbl">Warehouse</div>
          </div>
          <div class="tl-col">
            <img class="tl-flag" src="https://ik.imagekit.io/pbxb591q4z/FLAG/MYANMAR.png?tr=w-80,f-auto,q-80" alt="Myanmar" loading="lazy">
            <div class="tl-mid">${dot(3)}${line(3)}</div>
            <div class="tl-lbl">Myanmar</div>
          </div>
          <div class="tl-col">
            <img class="tl-flag" style="border-radius:5px" src="https://ik.imagekit.io/pbxb591q4z/Gizmo%20website/Done%20jpg%20logo.jpg?updatedAt=1793415869598&tr=w-80,f-auto,q-80" alt="Gizmo" loading="lazy">
            <div class="tl-mid">${dot(4)}</div>
            <div class="tl-lbl">Gizmo</div>
          </div>
        </div>
      </div>`;
    }).join('');

    if (document.getElementById('track-modal').classList.contains('open')) {
      const trackInput = document.getElementById('trackInp');
      if (trackInput) trackInput.value = '';
      openMod('result-modal');
      document.getElementById('parcels-wrap').scrollTop = 0;
      const resModalCard = document.querySelector('#result-modal .modal-card');
      if (resModalCard) resModalCard.scrollTop = 0;
    }

  } catch (error) {
    const errMsg = String((error && error.message) || '');
    const msg = (error && error.name === 'AbortError')
      ? 'ဆာဗာတုံ့ပြန်မှု ကြာမြင့်နေပါသည်။ ခေတ္တစောင့်ပြီး ပြန်စမ်းကြည့်ပါ။'
      : (error && error.code === 'permission-denied') || errMsg.toLowerCase().includes('permission')
        ? 'Tracking စနစ် ပြင်ဆင်နေဆဲဖြစ်ပါသည်။ ခေတ္တစောင့်ပြီး ပြန်စမ်းကြည့်ပါ။'
        : 'ချိတ်ဆက်မှု ပြတ်တောက်သွားပါသည်။ ခေတ္တစောင့်ပြီး ပြန်စမ်းကြည့်ပါ။';
    toast(msg);
  } finally {
    trackBtn.innerText = originalText;
    trackBtn.disabled = false;
  }
}

/* ──────────────────────────────────────────────
   Scroll, Keyboard Blur, Background Refresh & SW
────────────────────────────────────────────── */
let isScrolling = false;
window.addEventListener('scroll', () => {
  if (!isScrolling) {
    window.requestAnimationFrame(() => {
      const btn = fabUpEl || document.getElementById('fabUp');
      if (btn) btn.classList.toggle('show', window.scrollY > 280);
      isScrolling = false;
    });
    isScrolling = true;
  }
}, { passive: true });

window.addEventListener('touchstart', (e) => {
  const searchBar = document.getElementById('searchBar');
  if (document.activeElement === searchBar && e.target !== searchBar) {
    searchBar.blur();
  }
}, { passive: true });

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (activeProductId && !activeProduct && productNotFoundState === 'error') {
      retryActiveProduct();
    } else {
      fetchProducts(true);
    }
  }
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .catch(err => console.log('SW registration failed:', err));
  });
}
