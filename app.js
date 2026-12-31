(function () {
  const DB_NAME = "shop_acc_catalog_db";
  const DB_VER = 1;
  const STORE = "kv";
  const KEY_ACCOUNTS = "accounts_v1";
  const KEY_CONFIG = "config_v1";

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
    admin: false,
    filtered: [],
    idx: -1,
    zoom: 1,
    tx: 0,
    ty: 0,
    editingCode: null,
    selectedDataUrls: []
  };

  // IndexedDB helpers (handles large base64 images cleanly on phone & desktop)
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

  const $ = (id) => document.getElementById(id);
  const grid = $("catalogGrid");
  const emptyState = $("emptyState");
  const searchPanel = $("searchPanel");
  const searchInput = $("searchInput");
  const typeSelect = $("typeSelect");
  const sortSelect = $("sortSelect");
  const adminBar = $("adminBar");
  const toggleAdminBtn = $("toggleAdminBtn");
  const lightbox = $("lightbox");
  const lbImage = $("lbImage");
  const lbImgWrap = $("lbImgWrap");
  const lbStage = $("lbStage");
  const editModal = $("editModal");
  const settingsModal = $("settingsModal");
  const toast = $("toast");

  function syncBranding() {
    $("shopTitle").textContent = config.title || "Danh Sách Acc Kèm Giá , Ae Vào Lựa";
    document.title = config.title || "Danh mục sản phẩm";
    const phone = (config.zaloPhone || "").replace(/\D/g, "");
    $("lbZaloBtn").href = phone ? `https://zalo.me/${phone}` : (config.zaloUrl || "#");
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
      // Hide sold accounts from buyers; show them faded in admin mode
      if (!state.admin && a.status === "daban") return false;
      if (state.type === "needfix") {
        if (!a.needFix && !/^sửa\b/i.test((a.name || "").trim())) return false;
      } else if (state.type === "unnamed") {
        if ((a.name || "").trim() !== "" && (a.name || "").trim().toUpperCase() !== "SỬA") return false;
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

      card.innerHTML = `
        <div class="acc-img-wrap">
          <img src="${acc.image}" alt="${displayName}" loading="lazy" />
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
        if (editBtn) {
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

  // Lightbox + Crisp Native-Pixel Zoom / Pan (fixes iOS Safari blurry transform-scale texture)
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
      // Keep current scroll center while zooming
      const curW = lbImage.clientWidth || 1;
      const curH = lbImage.clientHeight || 1;
      const cx = (lbImgWrap.scrollLeft + lbImgWrap.clientWidth / 2) / curW;
      const cy = (lbImgWrap.scrollTop + lbImgWrap.clientHeight / 2) / curH;
      applyZoom(prev <= 1.02 ? 0.5 : cx, prev <= 1.02 ? 0.5 : cy);
    }
  }

  function renderLB() {
    const acc = state.filtered[state.idx];
    if (!acc) return;
    resetZoom();
    $("lbIndex").textContent = `${state.idx + 1} / ${state.filtered.length}`;
    lbImage.src = acc.image;
    lbImage.alt = acc.name || acc.code;
    $("lbTitle").textContent = (acc.name || "").trim() || `${acc.code} (Chưa ghi tên)`;
    $("lbPrice").innerHTML = formatPriceHtml(acc.strPrice);
    $("lbDesc").textContent = acc.description || config.defaultNote || "";
    $("lbPrevBtn").hidden = state.filtered.length <= 1;
    $("lbNextBtn").hidden = state.filtered.length <= 1;
  }

  function openLB(i) {
    state.idx = i;
    lightbox.hidden = false;
    document.body.style.overflow = "hidden";
    renderLB();
  }
  function closeLB() {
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

  // Admin: Upload & Edit
  function readFileAsOptimizedDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxW = 1800;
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
            resolve(canvas.toDataURL("image/webp", 0.86));
          } catch {
            resolve(canvas.toDataURL("image/jpeg", 0.86));
          }
        };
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
    state.editingCode = null;
    state.selectedDataUrls = [];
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
    const acc = allAccounts.find((a) => a.code === code);
    if (!acc) return;
    state.editingCode = code;
    state.selectedDataUrls = [];
    $("editModalTitle").textContent = `Sửa acc (${code})`;
    $("fileLabel").textContent = "Thay ảnh mới (bỏ qua nếu giữ ảnh cũ)";
    $("accFileInput").value = "";
    $("accFileInput").multiple = false;
    $("editPreviewImg").src = acc.image;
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
    state.selectedDataUrls = [];
  }

  $("accFileInput").addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    showToast(`Đang xử lý ${files.length} ảnh...`);
    const urls = [];
    for (const f of files) {
      try {
        urls.push(await readFileAsOptimizedDataUrl(f));
      } catch {}
    }
    state.selectedDataUrls = urls;
    if (urls.length) {
      $("editPreviewImg").src = urls[0];
      $("editPreviewCount").textContent = urls.length > 1
        ? `Đã chọn ${urls.length} ảnh — sẽ tạo ${urls.length} acc mới`
        : "Ảnh sẵn sàng";
      $("editPreviewWrap").hidden = false;
    }
  });

  $("editForm").addEventListener("submit", async (e) => {
    e.preventDefault();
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
      if (state.selectedDataUrls.length) {
        acc.image = state.selectedDataUrls[0];
        acc.images = [state.selectedDataUrls[0]];
      }
      await dbSet(KEY_ACCOUNTS, allAccounts);
      closeEditModal();
      applyFilters();
      if (!lightbox.hidden) renderLB();
      showToast("Đã lưu thay đổi!");
    } else {
      if (!state.selectedDataUrls.length) {
        showToast("Hãy chọn ít nhất 1 ảnh!");
        return;
      }
      const created = state.selectedDataUrls.map((url) => {
        const code = nextCode();
        const item = {
          id: Date.now() + Math.floor(Math.random() * 10000),
          code,
          name,
          price,
          strPrice,
          type,
          status: "con",
          image: url,
          images: [url],
          description,
          source: "upload-local"
        };
        allAccounts.unshift(item);
        return item;
      });
      await dbSet(KEY_ACCOUNTS, allAccounts);
      closeEditModal();
      applyFilters();
      showToast(`Đã đăng ${created.length} acc mới!`);
    }
  });

  $("deleteAccBtn").addEventListener("click", async () => {
    if (!state.editingCode) return;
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
    $("cfgTitleInput").value = config.title || "";
    $("cfgPhoneInput").value = config.zaloPhone || "";
    settingsModal.hidden = false;
  }

  $("settingsForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    config.title = $("cfgTitleInput").value.trim() || defaultConfig.title;
    config.zaloPhone = $("cfgPhoneInput").value.trim();
    await dbSet(KEY_CONFIG, config);
    syncBranding();
    settingsModal.hidden = true;
    showToast("Đã lưu cài đặt!");
  });

  $("exportDataBtn").addEventListener("click", () => {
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
    if (!f) return;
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
  function setAdmin(on) {
    state.admin = on;
    adminBar.hidden = !on;
    toggleAdminBtn.classList.toggle("active", on);
    applyFilters();
  }
  toggleAdminBtn.addEventListener("click", () => setAdmin(!state.admin));
  $("exitAdminBtn").addEventListener("click", () => setAdmin(false));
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
    if (acc) openEditModal(acc.code);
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
    if (!editModal.hidden || !settingsModal.hidden) {
      if (e.key === "Escape") { closeEditModal(); settingsModal.hidden = true; }
      return;
    }
    if (lightbox.hidden) return;
    if (e.key === "Escape") closeLB();
    if (e.key === "ArrowLeft") stepLB(-1);
    if (e.key === "ArrowRight") stepLB(1);
  });

  // Load persisted data from IndexedDB (if any), then render
  (async () => {
    const savedCfg = await dbGet(KEY_CONFIG);
    if (savedCfg) config = { ...defaultConfig, ...savedCfg };
    const savedAcc = await dbGet(KEY_ACCOUNTS);
    if (Array.isArray(savedAcc) && savedAcc.length) allAccounts = savedAcc;
    syncBranding();
    applyFilters();
  })();
})();
