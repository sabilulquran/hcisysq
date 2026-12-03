/**
 * Fungsi ukur bersama untuk audit desain rute.
 *
 * Semua fungsi di bawah dijalankan DI DALAM halaman lewat CDP, jadi harus mandiri:
 * tidak boleh memakai closure, impor, atau variabel modul.
 *
 * Dipakai oleh antrean.mjs dan boleh dipakai skrip audit lain supaya definisi
 * "apa yang dianggap cacat" hanya ada di satu tempat.
 */

/** Halaman dianggap siap bila main punya judul, ada teks, dan tidak ada penanda memuat. */
export function siap() {
  const main = document.querySelector("main");
  if (!main) return false;
  const teks = main.innerText ?? "";
  if (!teks.trim()) return false;
  if (!main.querySelector("h1, h2")) return false;
  return ![...main.querySelectorAll("*")].some((el) =>
    el.children.length === 0 && typeof el.innerText === "string"
    && /^(Memuat|Menyiapkan)\b/.test(el.innerText.trim()) && el.innerText.trim().length < 80);
}

/**
 * Satu potret terukur dari apa yang dilihat pengguna.
 * `tinggiViewport` dipakai untuk menilai apakah aksi utama ada di layar awal.
 */
export function ukur(tinggiViewport) {
  const main = document.querySelector("main") ?? document.body;
  const terlihat = (el) => el.checkVisibility({ contentVisibilityAuto: true, opacityProperty: true, visibilityProperty: true });
  const atas = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);
  const rapi = (s) => (s ?? "").replace(/\s+/g, " ").trim();

  // Tumpukan navigasi: nav/tablist di dalam main, berikut jumlah barisnya.
  const barisMenu = [...main.querySelectorAll("nav, [role='tablist']")].filter(terlihat).map((n) => {
    const anak = [...n.querySelectorAll("a, button, [role='tab']")].filter(terlihat);
    const barisY = new Set(anak.map((a) => Math.round(a.getBoundingClientRect().top)));
    return {
      label: n.getAttribute("aria-label") ?? n.getAttribute("role") ?? n.tagName,
      jumlahItem: anak.length,
      jumlahBaris: barisY.size,
      tinggi: Math.round(n.getBoundingClientRect().height),
      y: atas(n),
    };
  });

  const tombol = [...main.querySelectorAll("button")].filter(terlihat);
  const POLA_AKSI = /Ajukan|Buat|Tambah|Kirim|Mulai|Baca GPS|Tukar|Catat|Simpan|Unggah|Impor|Terbitkan|Jalankan|Hitung/;
  const utama = tombol.find((b) => POLA_AKSI.test(rapi(b.innerText)));

  // Hierarki: berapa lapis wadah berbingkai bersarang.
  let kedalamanKartu = 0;
  for (const el of main.querySelectorAll("*")) {
    if (!terlihat(el)) continue;
    const g = getComputedStyle(el);
    if (g.borderTopWidth === "0px" && g.boxShadow === "none") continue;
    let lapis = 0;
    for (let p = el; p && p !== main; p = p.parentElement) {
      const gp = getComputedStyle(p);
      if (gp.borderTopWidth !== "0px" || gp.boxShadow !== "none") lapis += 1;
    }
    if (lapis > kedalamanKartu) kedalamanKartu = lapis;
  }

  const panel = [...main.querySelectorAll("section, article")].filter(terlihat)
    .map((s) => ({ judul: rapi(s.querySelector("h2, h3")?.innerText).slice(0, 38), tinggi: Math.round(s.getBoundingClientRect().height) }))
    .filter((p) => p.tinggi > 40);

  // Tipografi: hitung tiap ukuran pada simpul daun yang benar-benar tampil.
  const ukuranFont = new Map();
  for (const el of main.querySelectorAll("*")) {
    if (el.children.length !== 0 || typeof el.innerText !== "string") continue;
    if (!el.innerText.trim() || !terlihat(el)) continue;
    const px = Math.round(parseFloat(getComputedStyle(el).fontSize));
    ukuranFont.set(px, (ukuranFont.get(px) ?? 0) + 1);
  }

  // Target sentuh: kontrol yang lebih pendek dari 32 px sulit dijangkau di ponsel.
  const kontrol = [...main.querySelectorAll("button, a[href], [role='tab'], select")].filter(terlihat);
  const targetKecil = kontrol
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.height > 0 && r.height < 32)
    .map(({ el, r }) => ({ teks: rapi(el.innerText).slice(0, 24), tinggi: Math.round(r.height) }));

  const meluber = [...main.querySelectorAll("*")].filter((el) => {
    if (!terlihat(el)) return false;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= window.innerWidth + 1) return false;
    for (let p = el.parentElement; p; p = p.parentElement) {
      if (getComputedStyle(p).overflowX !== "visible") return false;
    }
    return true;
  }).map((el) => ({ tag: el.tagName, teks: rapi(el.innerText).slice(0, 28), kanan: Math.round(el.getBoundingClientRect().right) })).slice(0, 4);

  // Teks terpotong: label yang dipangkas ellipsis sehingga artinya hilang.
  const terpotong = [...main.querySelectorAll("*")].filter((el) => {
    if (el.children.length !== 0 || !terlihat(el)) return false;
    if (typeof el.innerText !== "string" || !el.innerText.trim()) return false;
    const g = getComputedStyle(el);
    if (g.textOverflow !== "ellipsis" && g.overflow !== "hidden") return false;
    return el.scrollWidth > el.clientWidth + 1;
  }).map((el) => ({ teks: rapi(el.innerText).slice(0, 28), terlihatPx: el.clientWidth, perluPx: el.scrollWidth })).slice(0, 6);

  return {
    judul: rapi(main.querySelector("h1")?.innerText) || null,
    barisMenu,
    totalBarisMenu: barisMenu.reduce((n, b) => n + b.jumlahBaris, 0),
    tinggiMenu: barisMenu.reduce((n, b) => n + b.tinggi, 0),
    kontrolUtama: utama ? rapi(utama.innerText).slice(0, 40) : null,
    yKontrolUtama: utama ? atas(utama) : null,
    kontrolUtamaDiLayarAwal: utama ? atas(utama) + utama.getBoundingClientRect().height <= tinggiViewport : null,
    kedalamanKartu,
    panelTerpanjang: panel.length ? panel.reduce((a, b) => (b.tinggi > a.tinggi ? b : a)) : null,
    jumlahPanel: panel.length,
    ukuranFontTerkecil: [...ukuranFont.keys()].sort((a, b) => a - b)[0] ?? null,
    // UI-TYPE-001 menetapkan 11px (text-2xs) sebagai lantai yang disengaja, jadi yang
    // dihitung sebagai cacat hanyalah yang DI BAWAH lantai itu.
    fontDibawahLantai: [...ukuranFont.entries()].filter(([px]) => px < 11).reduce((n, [, c]) => n + c, 0),
    fontDiLantai11: ukuranFont.get(11) ?? 0,
    jumlahUkuranFont: ukuranFont.size,
    targetSentuhKecil: targetKecil.length,
    contohTargetKecil: targetKecil.slice(0, 3),
    barisTabel: [...main.querySelectorAll("table tbody tr")].filter(terlihat).length,
    adaPaginasi: [...main.querySelectorAll("button")].some((b) => /Berikutnya/.test(b.innerText ?? "")),
    tinggiHalaman: document.documentElement.scrollHeight,
    lebarLayout: window.innerWidth,
    halamanTergeserMendatar: document.documentElement.scrollWidth > window.innerWidth + 1,
    meluberTerlihat: meluber,
    teksTerpotong: terpotong,
    // Penanda hak akses: layar masuk atau penolakan berarti rute tidak benar-benar diuji.
    tandaMasuk: /Masuk untuk membuka layanan|Lupa kata sandi/.test(main.innerText ?? ""),
    tandaDitolak: /tidak memiliki akses|Akses ditolak|403/.test(main.innerText ?? ""),
  };
}
