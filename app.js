(function () {
  const DB_NAME = "shop_acc_catalog_db";
  const DB_VER = 1;
  const STORE = "kv";
  const KEY_ACCOUNTS = "accounts_v1";
  const KEY_CONFIG = "config_v1";
  const SESSION_ADMIN_KEY = "shopduc37_admin_unlocked";

  const defaultConfig = { ...(window.SHOP_CONFIG || {}) };
  const defaultAccounts = Array.isArray(window.ACCOUNTS)
    ? window.ACCOUNTS.map((a) => ({ ...a }))
    : [];

  let config = { ...defaultConfig };
  let allAccounts = [...defaultAccounts];

  const state = {
    query: "",
    type: "all",
    sort: "default",
    admin: sessionStorage.getItem(SESSION_ADMIN_KEY) === "1",
    filtered: [],
    idx: -1,
    zoom: 1,
    editingCode: null,
    selectedPairs: [] // [{ thumb, image }]
  };

  // IndexedDB helpers
  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function dbGet(key) {
    try {
      const db = await openDB();
      return await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      });
    } catch {
      return undefined;
    }
  }

  async function dbSet(key, val) {
    try {
      const db = await openDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }

  async function dbClear() {
    try {
      const db = await openDB();
      await new Promise((resolve) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        tx.oncomplete = () => resolve();
      });
    } catch {}
  }

  async function sha256Hex(str) {
    const buf = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  const $ = (id) => document.getElementById(id);
  const grid = $("catalogGrid");
  const emptyState = $("emptyState");
  const searchPanel = $("searchPanel");
  const searchInput = $("searchInput");
  const typeSelect = $("typeSelect");
  const sortSelect = $("sortSelect");
  const needFixOption = $("needFixOption");
  const adminBar = $("adminBar");
  const lbEditBtn = $("lbEditBtn");
  const lbHdStatus = $("lbHdStatus");
  const lightbox = $("lightbox");
  const lbImage = $("lbImage");
  const lbImgWrap = $("lbImgWrap");
  const lbStage = $("lbStage");
  const loginModal = $("loginModal");
  const editModal = $("editModal");
  const settingsModal = $("settingsModal");
  const toast = $("toast");

  function syncBranding() {
    $("shopTitle").textContent = config.title || "Danh Sách Acc Kèm Giá , Ae Vào Lựa";
    document.title = `${config.brandName || "ShopDuc37"} — ${config.title || "Danh Sách Acc"}`;
    const phone = (config.zaloPhone || "").replace(/\D/g, "");
    $("lbZaloBtn").href = phone ? `https://zalo.me/${phone}` : (config.zaloUrl || "#");
  }

  function syncAdminUI() {
    adminBar.hidden = !state.admin;
    lbEditBtn.hidden = !state.admin;
    needFixOption.hidden = !state.admin;
    if (!state.admin && state.type === "needfix") {
      state.type = "all";
      typeSelect.value = "all";
    }
  }

  function norm(s) {
    return (s || "").toString().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  }

  function esc(s) {
    return (s || "").toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function formatPriceHtml(str) {
    const s = esc(str || "Liên hệ");
    if (s.endsWith("₫")) {
      return `${s.slice(0, -1)}<span style="text-decoration:underline;text-underline-offset:2px;text-decoration-thickness:1px">đ</span>`;
    }
    return s;
  }

  function parseInputPrice(raw) {
    const s = (raw || "").trim();
    if (!s) return { price: null, strPrice: "Liên hệ" };
    const digits = s.replace(/[^\d]/g, "");
    if (/^\d[\d.,\s]*[₫đ]?$/.test(s) && digits.length >= 4) {
      const n = Number(digits);
      return { price: n, strPrice: `${n.toLocaleString("vi-VN")}₫` };
    }
    return { price: null, strPrice: s };
  }

  function showToast(msg) {
    toast.textContent = msg;
    toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => { toast.hidden = true; }, 2000);
  }

  function applyFilters() {
    const q = norm(state.query.trim());
    let list = allAccounts.filter((a) => {
      if (!state.admin && a.status === "daban") return false;
      if (state.type === "needfix") {
        if (!a.needFix && !/^sửa\b/i.test((a.name || "").trim())) return false;
      } else if (state.type !== "all" && a.type !== state.type) {
        return false;
      }
      if (q) {
        const hay = norm([a.code, a.name, a.strPrice, a.description, a.driveFile].join(" "));
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (state.sort === "price-asc") list = [...list].sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
    if (state.sort === "price-desc") list = [...list].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));

    state.filtered = list;
    renderGrid();
  }

  function renderGrid() {
    grid.innerHTML = "";
    if (!state.filtered.length) {
      emptyState.hidden = false;
      return;
    }
    emptyState.hidden = true;

    const frag = document.createDocumentFragment();
    state.filtered.forEach((acc, i) => {
      const card = document.createElement("article");
      card.className = `acc-card${acc.status === "daban" ? " is-sold" : ""}`;
      const hasName = (acc.name || "").trim().length > 0;
      const displayName = hasName ? esc(acc.name) : "Chưa ghi thông tin";
      const thumbSrc = acc.thumb || acc.image;
      const eager = i < 4;

      card.innerHTML = `
        <div class="acc-img-wrap">
          <img
            src="${thumbSrc}"
            alt="${displayName}"
            loading="${eager ? "eager" : "lazy"}"
            decoding="async"
            ${eager ? 'fetchpriority="high"' : ""}
          />
          ${state.admin && acc.status === "daban" ? `<span class="acc-sold-tag">ĐÃ BÁN</span>` : ""}
          ${state.admin ? `<button type="button" class="acc-edit-tag" data-edit="${esc(acc.code)}">Sửa</button>` : ""}
        </div>
        <div class="acc-content">
          <h2 class="acc-name${hasName ? "" : " is-empty"}">${displayName}</h2>
          <div class="acc-price">${formatPriceHtml(acc.strPrice)}</div>
        </div>
      `;

      card.addEventListener("click", (e) => {
        const editBtn = e.target.closest("[data-edit]");
        if (editBtn && state.admin) {
          e.stopPropagation();
          openEditModal(editBtn.dataset.edit);
          return;
        }
        if (state.admin) {
          openEditModal(acc.code);
        } else {
          openLB(i);
        }
      });

      frag.appendChild(card);
    });
    grid.appendChild(frag);
  }

  // Lightbox + Crisp Native-Pixel Zoom + Instant Thumb -> HD swap
  let hdLoadToken = 0;

  function fitBaseSize() {
    const sw = lbImgWrap.clientWidth || window.innerWidth;
    const sh = lbImgWrap.clientHeight || window.innerHeight;
    const nw = lbImage.naturalWidth || sw;
    const nh = lbImage.naturalHeight || sh;
    const ratio = Math.min(sw / nw, sh / nh);
    return { w: Math.max(1, nw * ratio), h: Math.max(1, nh * ratio) };
  }

  function applyZoom(centerXRatio, centerYRatio) {
    const pct = Math.round(state.zoom * 100);
    $("zoomResetBtn").textContent = `${pct}%`;
    const isZoomed = state.zoom > 1.02;
    lbImgWrap.classList.toggle("is-zoomed", isZoomed);

    if (!isZoomed) {
      lbImage.style.width = "";
      lbImage.style.height = "";
      lbImgWrap.scrollLeft = 0;
      lbImgWrap.scrollTop = 0;
      return;
    }

    const base = fitBaseSize();
    const targetW = Math.round(base.w * state.zoom);
    const targetH = Math.round(base.h * state.zoom);
    lbImage.style.width = `${targetW}px`;
    lbImage.style.height = `${targetH}px`;

    const rx = typeof centerXRatio === "number" ? centerXRatio : 0.5;
    const ry = typeof centerYRatio === "number" ? centerYRatio : 0.5;
    requestAnimationFrame(() => {
      lbImgWrap.scrollLeft = Math.max(0, targetW * rx - lbImgWrap.clientWidth / 2);
      lbImgWrap.scrollTop = Math.max(0, targetH * ry - lbImgWrap.clientHeight / 2);
    });
  }

  function resetZoom() { state.zoom = 1; applyZoom(); }
  function setZoom(z, rx, ry) {
    const prev = state.zoom;
    state.zoom = Math.max(1, Math.min(4, z));
    if (state.zoom === prev && state.zoom !== 1) return;
    if (state.zoom === 1) {
      applyZoom();
    } else if (typeof rx === "number") {
      applyZoom(rx, ry);
    } else {
      const curW = lbImage.clientWidth || 1;
      const curH = lbImage.clientHeight || 1;
      const cx = (lbImgWrap.scrollLeft + lbImgWrap.clientWidth / 2) / curW;
      const cy = (lbImgWrap.scrollTop + lbImgWrap.clientHeight / 2) / curH;
      applyZoom(prev <= 1.02 ? 0.5 : cx, prev <= 1.02 ? 0.5 : cy);
    }
  }

  function preloadHD(index) {
    if (index < 0 || index >= state.filtered.length) return;
    const url = state.filtered[index]?.image;
    if (!url) return;
    const pre = new Image();
    pre.src = url;
  }

  function renderLB() {
    const acc = state.filtered[state.idx];
    if (!acc) return;
    resetZoom();

    $("lbIndex").textContent = `${state.idx + 1} / ${state.filtered.length}`;
    lbImage.alt = acc.name || acc.code;
    $("lbTitle").textContent = (acc.name || "").trim() || `${acc.code} (Chưa ghi tên)`;
    $("lbPrice").innerHTML = formatPriceHtml(acc.strPrice);
    $("lbDesc").textContent = acc.description || config.defaultNote || "";
    $("lbPrevBtn").hidden = state.filtered.length <= 1;
    $("lbNextBtn").hidden = state.filtered.length <= 1;

    // Instant cached thumbnail first, then upgrade seamlessly to 2000px HD
    const token = ++hdLoadToken;
    const thumbSrc = acc.thumb || acc.image;
    const hdSrc = acc.image;
    lbImage.src = thumbSrc;

    if (hdSrc && hdSrc !== thumbSrc) {
      lbHdStatus.hidden = false;
      const hd = new Image();
      hd.onload = () => {
        if (token !== hdLoadToken) return;
        lbImage.src = hdSrc;
        lbHdStatus.hidden = true;
        if (state.zoom > 1.02) applyZoom();
      };
      hd.onerror = () => {
        if (token === hdLoadToken) lbHdStatus.hidden = true;
      };
      hd.src = hdSrc;
    } else {
      lbHdStatus.hidden = true;
    }

    // Preload adjacent HD images in background
    preloadHD((state.idx + 1) % state.filtered.length);
    preloadHD((state.idx - 1 + state.filtered.length) % state.filtered.length);
  }

  function openLB(i) {
    state.idx = i;
    lightbox.hidden = false;
    document.body.style.overflow = "hidden";
    renderLB();
  }
  function closeLB() {
    hdLoadToken++;
    lightbox.hidden = true;
    document.body.style.overflow = "";
    resetZoom();
  }
  function stepLB(d) {
    if (state.filtered.length <= 1) return;
    state.idx = (state.idx + d + state.filtered.length) % state.filtered.length;
    renderLB();
  }

  let lastTap = 0, pDist = 0, pZoom = 1, pCx = 0.5, pCy = 0.5;
  lbImgWrap.addEventListener("pointerdown", (e) => {
    const now = Date.now();
    if (now - lastTap < 280) {
      const rect = lbImage.getBoundingClientRect();
      const rx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
      const ry = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
      state.zoom > 1.02 ? resetZoom() : setZoom(2.5, rx, ry);
      lastTap = 0;
    } else {
      lastTap = now;
    }
  });
  lbStage.addEventListener("wheel", (e) => {
    if (lightbox.hidden) return;
    e.preventDefault();
    const rect = lbImage.getBoundingClientRect();
    const rx = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
    const ry = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
    setZoom(state.zoom + (e.deltaY < 0 ? 0.35 : -0.35), rx, ry);
  }, { passive: false });
  lbStage.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) {
      pDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      pZoom = state.zoom;
      const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
      const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
      const rect = lbImage.getBoundingClientRect();
      pCx = rect.width ? (midX - rect.left) / rect.width : 0.5;
      pCy = rect.height ? (midY - rect.top) / rect.height : 0.5;
    }
  }, { passive: true });
  lbStage.addEventListener("touchmove", (e) => {
    if (e.touches.length === 2 && pDist > 0) {
      e.preventDefault();
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      setZoom(pZoom * (d / pDist), pCx, pCy);
    }
  }, { passive: false });

  // Hidden 5-tap trigger on "ShopDuc37" title to open Admin Login
  let tapCount = 0;
  let tapTimer = null;
  function handleBrandTap() {
    if (state.admin) {
      adminBar.scrollIntoView({ behavior: "smooth" });
      return;
    }
    tapCount++;
    clearTimeout(tapTimer);
    if (tapCount >= 5) {
      tapCount = 0;
      $("adminPinInput").value = "";
      $("loginError").hidden = true;
      loginModal.hidden = false;
      setTimeout(() => $("adminPinInput").focus(), 50);
      return;
    }
    tapTimer = setTimeout(() => { tapCount = 0; }, 2200);
  }
  $("brandTrigger").addEventListener("click", handleBrandTap);

  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = $("adminPinInput").value;
    const hash = await sha256Hex(entered);
    const expected = config.adminPinHash || defaultConfig.adminPinHash;
    if (hash === expected) {
      state.admin = true;
      sessionStorage.setItem(SESSION_ADMIN_KEY, "1");
      loginModal.hidden = true;
      syncAdminUI();
      applyFilters();
      showToast("Đã đăng nhập quản trị viên!");
    } else {
      $("loginError").hidden = false;
      $("adminPinInput").value = "";
      $("adminPinInput").focus();
    }
  });

  function closeLogin() { loginModal.hidden = true; }
  $("closeLoginBtn").addEventListener("click", closeLogin);
  $("cancelLoginBtn").addEventListener("click", closeLogin);

  $("logoutAdminBtn").addEventListener("click", () => {
    state.admin = false;
    sessionStorage.removeItem(SESSION_ADMIN_KEY);
    syncAdminUI();
    applyFilters();
    showToast("Đã khóa chế độ quản trị.");
  });

  // Admin: Upload & Edit (generates both fast 720px thumb and 1800px HD)
  function resizeToDataUrl(img, maxW, quality) {
    let w = img.width;
    let h = img.height;
    if (w > maxW) {
      h = Math.round(h * (maxW / w));
      w = maxW;
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d").drawImage(img, 0, 0, w, h);
    try {
      return canvas.toDataURL("image/webp", quality);
    } catch {
      return canvas.toDataURL("image/jpeg", quality);
    }
  }

  function processUploadedFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => resolve({
          thumb: resizeToDataUrl(img, 720, 0.78),
          image: resizeToDataUrl(img, 1800, 0.86)
        });
        img.onerror = reject;
        img.src = reader.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  function nextCode() {
    let max = 0;
    allAccounts.forEach((a) => {
      const m = /^ACC(\d+)$/.exec(a.code || "");
      if (m) max = Math.max(max, Number(m[1]));
    });
    return `ACC${String(max + 1).padStart(3, "0")}`;
  }

  function openUploadModal() {
    if (!state.admin) return;
    state.editingCode = null;
    state.selectedPairs = [];
    $("editModalTitle").textContent = "Up ảnh acc mới";
    $("fileLabel").textContent = "Chọn ảnh (có thể chọn nhiều ảnh cùng lúc)";
    $("accFileInput").value = "";
    $("accFileInput").multiple = true;
    $("editPreviewWrap").hidden = true;
    $("accNameInput").value = "";
    $("accPriceInput").value = "";
    $("accTypeInput").value = "ban";
    $("accDescInput").value = config.defaultNote || "";
    $("statusRow").hidden = true;
    $("deleteAccBtn").hidden = true;
    $("saveEditBtn").textContent = "Đăng lên web";
    editModal.hidden = false;
  }

  function openEditModal(code) {
    if (!state.admin) return;
    const acc = allAccounts.find((a) => a.code === code);
    if (!acc) return;
    state.editingCode = code;
    state.selectedPairs = [];
    $("editModalTitle").textContent = `Sửa acc (${code})`;
    $("fileLabel").textContent = "Thay ảnh mới (bỏ qua nếu giữ ảnh cũ)";
    $("accFileInput").value = "";
    $("accFileInput").multiple = false;
    $("editPreviewImg").src = acc.thumb || acc.image;
    $("editPreviewCount").textContent = acc.driveFile ? `File gốc: ${acc.driveFile}` : `Mã: ${acc.code}`;
    $("editPreviewWrap").hidden = false;
    $("accNameInput").value = acc.name || "";
    $("accPriceInput").value = acc.strPrice && acc.strPrice !== "Liên hệ" ? acc.strPrice : "";
    $("accTypeInput").value = acc.type || "ban";
    $("accStatusInput").value = acc.status || "con";
    $("accCodeRead").value = acc.code;
    $("accDescInput").value = acc.description || "";
    $("statusRow").hidden = false;
    $("deleteAccBtn").hidden = false;
    $("saveEditBtn").textContent = "Lưu thay đổi";
    editModal.hidden = false;
  }

  function closeEditModal() {
    editModal.hidden = true;
    state.editingCode = null;
    state.selectedPairs = [];
  }

  $("accFileInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    showToast(`Đang tối ưu ${files.length} ảnh...`);
    const pairs = [];
    for (const f of files) {
      try { pairs.push(await processUploadedFile(f)); } catch {}
    }
    state.selectedPairs = pairs;
    if (pairs.length) {
      $("editPreviewImg").src = pairs[0].thumb;
      $("editPreviewCount").textContent = pairs.length > 1
        ? `Đã chọn ${pairs.length} ảnh — sẽ tạo ${pairs.length} acc mới`
        : "Ảnh sẵn sàng (thumb + HD)";
      $("editPreviewWrap").hidden = false;
    }
  });

  $("editForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.admin) return;
    const name = $("accNameInput").value.trim();
    const { price, strPrice } = parseInputPrice($("accPriceInput").value);
    const type = $("accTypeInput").value;
    const description = $("accDescInput").value.trim();

    if (state.editingCode) {
      const acc = allAccounts.find((a) => a.code === state.editingCode);
      if (!acc) return;
      acc.name = name;
      acc.price = price;
      acc.strPrice = strPrice;
      acc.type = type;
      acc.status = $("accStatusInput").value;
      acc.description = description;
      if (state.selectedPairs.length) {
        acc.thumb = state.selectedPairs[0].thumb;
        acc.image = state.selectedPairs[0].image;
        acc.images = [state.selectedPairs[0].image];
      }
      await dbSet(KEY_ACCOUNTS, allAccounts);
      closeEditModal();
      applyFilters();
      if (!lightbox.hidden) renderLB();
      showToast("Đã lưu thay đổi!");
    } else {
      if (!state.selectedPairs.length) {
        showToast("Hãy chọn ít nhất 1 ảnh!");
        return;
      }
      state.selectedPairs.forEach((p) => {
        const code = nextCode();
        allAccounts.unshift({
          id: Date.now() + Math.floor(Math.random() * 10000),
          code,
          name,
          price,
          strPrice,
          type,
          status: "con",
          thumb: p.thumb,
          image: p.image,
          images: [p.image],
          description,
          source: "upload-local"
        });
      });
      await dbSet(KEY_ACCOUNTS, allAccounts);
      closeEditModal();
      applyFilters();
      showToast(`Đã đăng ${state.selectedPairs.length} acc mới!`);
    }
  });

  $("deleteAccBtn").addEventListener("click", async () => {
    if (!state.admin || !state.editingCode) return;
    if (!confirm(`Xóa acc ${state.editingCode}?`)) return;
    allAccounts = allAccounts.filter((a) => a.code !== state.editingCode);
    await dbSet(KEY_ACCOUNTS, allAccounts);
    closeEditModal();
    closeLB();
    applyFilters();
    showToast("Đã xóa acc.");
  });

  // Settings
  function openSettings() {
    if (!state.admin) return;
    $("cfgTitleInput").value = config.title || "";
    $("cfgPhoneInput").value = config.zaloPhone || "";
    $("cfgNewPinInput").value = "";
    settingsModal.hidden = false;
  }

  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.admin) return;
    config.title = $("cfgTitleInput").value.trim() || defaultConfig.title;
    config.zaloPhone = $("cfgPhoneInput").value.trim();
    const newPin = $("cfgNewPinInput").value.trim();
    if (newPin) {
      config.adminPinHash = await sha256Hex(newPin);
    }
    await dbSet(KEY_CONFIG, config);
    syncBranding();
    settingsModal.hidden = true;
    showToast(newPin ? "Đã lưu cài đặt & đổi mật khẩu!" : "Đã lưu cài đặt!");
  });

  $("exportDataBtn").addEventListener("click", () => {
    if (!state.admin) return;
    const payload = JSON.stringify({ config, accounts: allAccounts }, null, 2);
    const blob = new Blob([payload], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "shop-acc-data.json";
    a.click();
    URL.revokeObjectURL(a.href);
    showToast("Đã xuất file shop-acc-data.json");
  });

  $("importJsonBtn").addEventListener("click", () => $("importJsonInput").click());
  $("importJsonInput").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (!f || !state.admin) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (parsed.config) config = { ...defaultConfig, ...parsed.config };
      if (Array.isArray(parsed.accounts)) allAccounts = parsed.accounts;
      await dbSet(KEY_CONFIG, config);
      await dbSet(KEY_ACCOUNTS, allAccounts);
      syncBranding();
      applyFilters();
      settingsModal.hidden = true;
      showToast("Đã nhập dữ liệu thành công!");
    } catch {
      showToast("File JSON không hợp lệ.");
    }
  });

  $("resetDefaultDataBtn").addEventListener("click", async () => {
    if (!state.admin) return;
    if (!confirm("Khôi phục về danh sách gốc? Mọi chỉnh sửa trên trình duyệt này sẽ bị xóa.")) return;
    await dbClear();
    config = { ...defaultConfig };
    allAccounts = defaultAccounts.map((a) => ({ ...a }));
    syncBranding();
    applyFilters();
    settingsModal.hidden = true;
    showToast("Đã khôi phục mặc định!");
  });

  // Wire buttons
  $("backHomeBtn").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
  $("toggleSearchBtn").addEventListener("click", () => {
    searchPanel.hidden = !searchPanel.hidden;
    if (!searchPanel.hidden) searchInput.focus();
  });
  $("openUploadBtn").addEventListener("click", openUploadModal);
  $("openSettingsBtn").addEventListener("click", openSettings);
  $("closeEditModalBtn").addEventListener("click", closeEditModal);
  $("cancelEditBtn").addEventListener("click", closeEditModal);
  $("closeSettingsBtn").addEventListener("click", () => { settingsModal.hidden = true; });
  $("cancelSettingsBtn").addEventListener("click", () => { settingsModal.hidden = true; });

  searchInput.addEventListener("input", () => { state.query = searchInput.value; applyFilters(); });
  typeSelect.addEventListener("change", () => { state.type = typeSelect.value; applyFilters(); });
  sortSelect.addEventListener("change", () => { state.sort = sortSelect.value; applyFilters(); });
  $("resetFiltersBtn").addEventListener("click", () => {
    state.query = ""; state.type = "all"; state.sort = "default";
    searchInput.value = ""; typeSelect.value = "all"; sortSelect.value = "default";
    applyFilters();
  });

  $("lbCloseBtn").addEventListener("click", closeLB);
  $("lbPrevBtn").addEventListener("click", () => stepLB(-1));
  $("lbNextBtn").addEventListener("click", () => stepLB(1));
  $("zoomInBtn").addEventListener("click", () => setZoom(state.zoom + 0.5));
  $("zoomOutBtn").addEventListener("click", () => setZoom(state.zoom - 0.5));
  $("zoomResetBtn").addEventListener("click", resetZoom);
  $("lbEditBtn").addEventListener("click", () => {
    const acc = state.filtered[state.idx];
    if (acc && state.admin) openEditModal(acc.code);
  });
  $("copyInfoBtn").addEventListener("click", async () => {
    const acc = state.filtered[state.idx];
    if (!acc) return;
    try {
      await navigator.clipboard.writeText(`${acc.name || acc.code}\nGiá: ${acc.strPrice || "Liên hệ"}`);
      showToast("Đã copy thông tin acc!");
    } catch {
      showToast("Không copy được.");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (!loginModal.hidden || !editModal.hidden || !settingsModal.hidden) {
      if (e.key === "Escape") { closeLogin(); closeEditModal(); settingsModal.hidden = true; }
      return;
    }
    if (lightbox.hidden) return;
    if (e.key === "Escape") closeLB();
    if (e.key === "ArrowLeft") stepLB(-1);
    if (e.key === "ArrowRight") stepLB(1);
  });

  // Load persisted data from IndexedDB, then render
  (async () => {
    const savedCfg = await dbGet(KEY_CONFIG);
    if (savedCfg) config = { ...defaultConfig, ...savedCfg };
    const savedAcc = await dbGet(KEY_ACCOUNTS);
    if (Array.isArray(savedAcc) && savedAcc.length) allAccounts = savedAcc;
    syncBranding();
    syncAdminUI();
    applyFilters();
  })();
})();
