/**
 * lib/autocrop.ts — crop OTOMATIS area nota dari foto (OpenCV.js, client-side).
 *
 * Dipakai SATU KALI di app/scan/page.tsx, tepat setelah foto diambil:
 * foto -> deteksi quad tepi nota -> warpPerspective -> foto hasil crop
 * dipakai ke langkah edit. TIDAK ADA OCR di sini — hanya geometri gambar.
 *
 * OpenCV.js 4.8.0 dilayani dari aplikasi sendiri (public/opencv/opencv.js,
 * single file, wasm embedded sebagai base64 data URI — tidak butuh file
 * .wasm terpisah). Script TIDAK di-bundle dan TIDAK di-load di halaman
 * lain: lazy-load via dynamic <script> saat pertama kali dipanggil, dan
 * promise load-nya di-cache (loadOpenCv).
 *
 * Kontrak penting: autoCropReceipt() TIDAK PERNAH throw ke pemanggil UI.
 * Load gagal / timeout / tidak ada quad valid -> resolve fallback
 * { dataUrl: <asli>, cropped: false, reason } supaya alur scan tetap jalan
 * dengan foto asli utuh.
 *
 * Helper geometri (orderPoints / polygonArea / isConvexQuad /
 * isValidReceiptQuad / padQuad) adalah fungsi MURNI tanpa OpenCV — bisa
 * di-unit-test di Node (lib/__tests__/autocrop.test.ts).
 */

/** Satu titik 2D (koordinat piksel). */
export interface Point {
  x: number;
  y: number;
}

/** Quad terurut: [kiri-atas, kanan-atas, kanan-bawah, kiri-bawah]. */
export type OrderedQuad = [Point, Point, Point, Point];

export interface AutoCropResult {
  /** Foto hasil crop (JPEG dataUrl) atau foto asli bila gagal. */
  dataUrl: string;
  /** true bila foto benar-benar di-crop. */
  cropped: boolean;
  /** Alasan fallback bila cropped === false (ditampilkan jujur ke staff). */
  reason?: string;
}

/** Sisi terpanjang gambar yang didekode sebelum deteksi (px). */
export const AUTOCROP_MAX_SIDE = 1600;
/** Timeout load OpenCV (ms). */
export const AUTOCROP_LOAD_TIMEOUT_MS = 15_000;
/** Kualitas JPEG hasil crop (0..1). */
export const AUTOCROP_JPEG_QUALITY = 0.85;
/** Padding di sekeliling quad hasil deteksi (fraksi, ~2%). */
export const AUTOCROP_PAD_FRACTION = 0.02;
/** Luas quad minimum sebagai fraksi luas foto. */
export const AUTOCROP_MIN_AREA_FRACTION = 0.25;
/** Luas quad maksimum sebagai fraksi luas foto (bukan hampir seluruh frame). */
export const AUTOCROP_MAX_AREA_FRACTION = 0.98;

// ---------------------------------------------------------------------------
// Geometri murni (tanpa OpenCV — bisa di-test di Node)
// ---------------------------------------------------------------------------

function dist(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Urutkan 4 titik sembarang menjadi [TL, TR, BR, BL].
 * TL = jumlah (x+y) terkecil, BR = terbesar; TR = selisih (x-y) terbesar,
 * BL = terkecil. Aturan klasik document-scanner.
 */
export function orderPoints(pts: readonly Point[]): OrderedQuad {
  if (pts.length !== 4) throw new Error('orderPoints butuh tepat 4 titik');
  const [p0, p1, p2, p3] = pts as [Point, Point, Point, Point];
  const sum = pts.map((p) => p.x + p.y);
  const diff = pts.map((p) => p.x - p.y);
  const tl = pts[sum.indexOf(Math.min(...sum))];
  const br = pts[sum.indexOf(Math.max(...sum))];
  const tr = pts[diff.indexOf(Math.max(...diff))];
  const bl = pts[diff.indexOf(Math.min(...diff))];
  if (!tl || !br || !tr || !bl || !p0 || !p1 || !p2 || !p3) {
    throw new Error('orderPoints gagal mengurutkan titik');
  }
  return [tl, tr, br, bl];
}

/** Luas poligon (shoelace), selalu positif. */
export function polygonArea(pts: readonly Point[]): number {
  let acc = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (!a || !b) continue;
    acc += a.x * b.y - b.x * a.y;
  }
  return Math.abs(acc) / 2;
}

/** Cek cembung: semua cross product antar sisi berturutan se-tanda. */
export function isConvexQuad(pts: readonly Point[]): boolean {
  if (pts.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % 4];
    const c = pts[(i + 2) % 4];
    if (!a || !b || !c) return false;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

export interface QuadValidation {
  valid: boolean;
  reason?: string;
}

/**
 * Validasi quad kandidat sebagai area nota pada foto berukuran imgW x imgH:
 * - tepat 4 titik berbeda, cembung
 * - luas quad > 25% luas foto (nota harus dominan di frame)
 * - luas quad < 98% luas foto (bukan hampir seluruh frame — kalau nota
 *   memang memenuhi frame, crop tidak ada gunanya)
 * - sisi-sisi masuk akal: sisi terpendek >= 8% sisi terpendek foto, sisi
 *   terpanjang <= 1.6x sisi terpanjang foto (diagonal masih masuk akal)
 * - rasio aspek bounding box 0.15..7 (nota bisa panjang, tapi bukan garis)
 * - bounding box tidak menutupi >= 99% lebar DAN >= 99% tinggi sekaligus
 */
export function isValidReceiptQuad(
  pts: readonly Point[],
  imgW: number,
  imgH: number,
): QuadValidation {
  if (pts.length !== 4) return { valid: false, reason: 'bukan 4 titik' };
  const [a, b, c, d] = pts as [Point, Point, Point, Point];
  if (!a || !b || !c || !d) return { valid: false, reason: 'titik tidak lengkap' };
  if (imgW <= 0 || imgH <= 0) return { valid: false, reason: 'ukuran foto tidak valid' };
  for (let i = 0; i < 4; i += 1) {
    for (let j = i + 1; j < 4; j += 1) {
      const p = pts[i];
      const q = pts[j];
      if (p && q && p.x === q.x && p.y === q.y) {
        return { valid: false, reason: 'ada titik kembar' };
      }
    }
  }
  if (!isConvexQuad(pts)) return { valid: false, reason: 'quad tidak cembung' };
  const area = polygonArea(pts);
  const imgArea = imgW * imgH;
  const frac = area / imgArea;
  if (frac < AUTOCROP_MIN_AREA_FRACTION) {
    return { valid: false, reason: `area quad terlalu kecil (${Math.round(frac * 100)}% foto)` };
  }
  if (frac > AUTOCROP_MAX_AREA_FRACTION) {
    return { valid: false, reason: `area quad hampir seluruh frame (${Math.round(frac * 100)}% foto)` };
  }
  const edges = [dist(a, b), dist(b, c), dist(c, d), dist(d, a)];
  const minEdge = Math.min(...edges);
  const maxEdge = Math.max(...edges);
  if (minEdge < 0.08 * Math.min(imgW, imgH)) {
    return { valid: false, reason: 'ada sisi quad terlalu pendek' };
  }
  if (maxEdge > 1.6 * Math.max(imgW, imgH)) {
    return { valid: false, reason: 'ada sisi quad terlalu panjang' };
  }
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const bw = Math.max(...xs) - Math.min(...xs);
  const bh = Math.max(...ys) - Math.min(...ys);
  if (bw <= 0 || bh <= 0) return { valid: false, reason: 'bounding box kosong' };
  const aspect = bw / bh;
  if (aspect < 0.15 || aspect > 7) {
    return { valid: false, reason: `rasio aspek tidak masuk akal (${aspect.toFixed(2)})` };
  }
  if (bw >= 0.99 * imgW && bh >= 0.99 * imgH) {
    return { valid: false, reason: 'quad menutupi hampir seluruh frame' };
  }
  return { valid: true };
}

/**
 * Kembangkan quad ~2% dari titik tengahnya (supaya tepi nota tidak
 * terpotong rapat), lalu clamp ke dalam frame foto.
 */
export function padQuad(
  quad: OrderedQuad,
  imgW: number,
  imgH: number,
  padFraction: number = AUTOCROP_PAD_FRACTION,
): OrderedQuad {
  const cx = quad.reduce((s, p) => s + p.x, 0) / 4;
  const cy = quad.reduce((s, p) => s + p.y, 0) / 4;
  const k = 1 + padFraction;
  return quad.map((p) => ({
    x: Math.min(imgW - 1, Math.max(0, cx + (p.x - cx) * k)),
    y: Math.min(imgH - 1, Math.max(0, cy + (p.y - cy) * k)),
  })) as OrderedQuad;
}

// ---------------------------------------------------------------------------
// Lazy-load OpenCV.js (script tag, di-cache)
// ---------------------------------------------------------------------------

/**
 * Modul Emscripten OpenCV — tipenya sengaja longgar: API yang dipakai di
 * sini hanya sebagian kecil dari modul, dan definisi @types/opencv.js
 * tidak tersedia di repo. `any` di sini terbatas pada boundary modul ini.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CvModule = { [key: string]: any };

declare global {
  interface Window {
    cv?: CvModule;
  }
}

const OPENCV_URL = '/opencv/opencv.js';

let loadPromise: Promise<void> | null = null;

/**
 * Instance OpenCV yang sudah siap. Disimpan di variabel modul — JANGAN
 * pernah dijadikan nilai resolve() sebuah Promise: modul Emscripten cv
 * adalah thenable (punya .then), sehingga resolve(cv) membuat mesin
 * Promise memanggil cv.then() dan thread utama macet di dalam
 * Module.then (terbukti via CDP Debugger.pause, 7 Des 2026).
 */
let cvInstance: CvModule | null = null;

/** Tunggu sampai runtime OpenCV siap (cv.Mat tersedia). Poll, bukan sleep buta.
 *
 * JANGAN PERNAH resolve() promise ini (atau promise lain) dengan modul cv:
 * cv adalah thenable Emscripten (punya .then), sehingga resolve(cv) membuat
 * mesin Promise memanggil cv.then() dan thread utama macet di dalam
 * Module.then (terbukti via CDP Debugger.pause, 7 Des 2026). Modul
 * disimpan di cvInstance, promise resolve dengan void. */
function waitCvReady(timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      const cv = typeof window !== 'undefined' ? window.cv : undefined;
      if (cv && typeof cv.Mat === 'function') {
        cvInstance = cv;
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`OpenCV tidak siap dalam ${Math.round(timeoutMs / 1000)} detik`));
        return;
      }
      window.setTimeout(tick, 50);
    };
    tick();
  });
}

/** Muat /opencv/opencv.js sekali (promise di-cache antar panggilan). */
function loadOpenCv(timeoutMs: number = AUTOCROP_LOAD_TIMEOUT_MS): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('auto-crop hanya jalan di browser'));
  }
  if (!loadPromise) {
    loadPromise = new Promise<void>((resolve, reject) => {
      const existing = document.querySelector(`script[src="${OPENCV_URL}"]`);
      if (existing) {
        waitCvReady(timeoutMs).then(() => resolve(), reject);
        return;
      }
      const script = document.createElement('script');
      script.src = OPENCV_URL;
      script.async = true;
      const timer = window.setTimeout(() => {
        script.remove();
        loadPromise = null;
        reject(new Error(`Memuat OpenCV timeout ${Math.round(timeoutMs / 1000)} detik`));
      }, timeoutMs);
      script.onload = () => {
        window.clearTimeout(timer);
        waitCvReady(timeoutMs).then(
          () => resolve(),
          (e: unknown) => {
            loadPromise = null;
            reject(e instanceof Error ? e : new Error(String(e)));
          },
        );
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        loadPromise = null;
        reject(new Error('Gagal memuat /opencv/opencv.js'));
      };
      document.head.appendChild(script);
    });
  }
  return loadPromise;
}

// ---------------------------------------------------------------------------
// Deteksi + warp (browser only)
// ---------------------------------------------------------------------------

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar'));
    img.src = src;
  });
}

function fallback(dataUrl: string, reason: string): AutoCropResult {
  return { dataUrl, cropped: false, reason };
}

/**
 * Deteksi area nota pada foto dan crop otomatis (perspektif diluruskan).
 * TIDAK PERNAH throw: semua kegagalan -> fallback foto asli + reason.
 *
 * Pipeline: downscale (maks 1600px) -> grayscale -> GaussianBlur 5x5 ->
 * Canny(50,150) -> MORPH_CLOSE 9x9 (sambung tepi nota yang terputus —
 * tanpa ini, pada foto fixture TASIK JAYA kontur terbesar hanya 1,3%
 * luas foto, yaitu watermark, bukan tepi nota) -> findContours
 * (RETR_LIST) -> 8 kontur terbesar -> tiap kontur dicoba 3 tafsir quad
 * (approxPolyDP, convexHull + approxPolyDP, minAreaRect) -> dari semua
 * quad VALID dipilih yang LUASNYA TERBESAR (paling inklusif: pada foto
 * fixture, minAreaRect 52% luas foto mencakup kop TASIK JAYA + tanggal,
 * sementara hull-approx 43% memotong kop toko) -> warpPerspective +
 * padding 2% -> JPEG 0.85.
 */
export async function autoCropReceipt(dataUrl: string): Promise<AutoCropResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return fallback(dataUrl, 'auto-crop hanya tersedia di browser');
  }
  try {
    await loadOpenCv();
  } catch (e) {
    return fallback(dataUrl, e instanceof Error ? e.message : 'OpenCV gagal dimuat');
  }
  const cv: CvModule | null = cvInstance ?? (typeof window !== 'undefined' ? window.cv : undefined) ?? null;
  if (!cv) return fallback(dataUrl, 'OpenCV tidak tersedia setelah dimuat');

  let src: CvModule | null = null;
  let gray: CvModule | null = null;
  let blurred: CvModule | null = null;
  let edges: CvModule | null = null;
  let contours: CvModule | null = null;
  let hierarchy: CvModule | null = null;
  let warped: CvModule | null = null;
  try {
    const img = await loadImageEl(dataUrl);
    const scale = Math.min(1, AUTOCROP_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return fallback(dataUrl, 'Canvas 2D tidak tersedia');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    src = cv.imread(canvas);
    gray = new cv.Mat();
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    blurred = new cv.Mat();
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);
    edges = new cv.Mat();
    cv.Canny(blurred, edges, 50, 150);
    // Sambung tepi yang terputus (foto agak lembut / kontras tepi rendah):
    // tanpa closing, kontur terbesar pada foto fixture hanya watermark.
    const closeKernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9));
    try {
      cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, closeKernel);
    } finally {
      closeKernel.delete();
    }
    contours = new cv.MatVector();
    hierarchy = new cv.Mat();
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
    if (!contours) return fallback(dataUrl, 'Deteksi kontur gagal');
    const contourVec = contours;

    // Kontur diurutkan luas menurun — coba 8 terbesar.
    const areas: { idx: number; area: number }[] = [];
    for (let i = 0; i < contourVec.size(); i += 1) {
      const c = contourVec.get(i);
      areas.push({ idx: i, area: cv.contourArea(c) });
    }
    areas.sort((x, y) => y.area - x.area);

    // Tiap kontur dicoba 3 tafsir quad; dari semua quad VALID dipilih yang
    // LUASNYA TERBESAR (paling inklusif — tidak memotong isi nota).
    let bestQuad: OrderedQuad | null = null;
    let bestArea = 0;
    let lastReason = 'tidak ada kontur tepi nota yang ditemukan';
    const consider = (pts: Point[]) => {
      if (pts.length !== 4) return;
      let ordered: OrderedQuad;
      try {
        ordered = orderPoints(pts);
      } catch {
        return;
      }
      const check = isValidReceiptQuad(ordered, w, h);
      if (!check.valid) {
        lastReason = check.reason ?? 'quad tidak valid';
        return;
      }
      const area = polygonArea(ordered);
      if (area > bestArea) {
        bestArea = area;
        bestQuad = ordered;
      }
    };
    for (const { idx } of areas.slice(0, 8)) {
      const contour = contourVec.get(idx);
      const peri = cv.arcLength(contour, true);
      // Tafsir 1: approxPolyDP langsung.
      const approx = new cv.Mat();
      try {
        cv.approxPolyDP(contour, approx, 0.02 * peri, true);
        if (approx.rows === 4) {
          const pts: Point[] = [];
          for (let r = 0; r < 4; r += 1) {
            pts.push({ x: approx.data32S[r * 2] ?? 0, y: approx.data32S[r * 2 + 1] ?? 0 });
          }
          consider(pts);
        }
      } finally {
        approx.delete();
      }
      // Tafsir 2: convex hull dulu (rapikan cekungan, mis. tepi terpotong
      // lembar lain), lalu approxPolyDP.
      const hull = new cv.Mat();
      try {
        cv.convexHull(contour, hull);
        const hullPeri = cv.arcLength(hull, true);
        const hullApprox = new cv.Mat();
        try {
          cv.approxPolyDP(hull, hullApprox, 0.02 * hullPeri, true);
          if (hullApprox.rows === 4) {
            const pts: Point[] = [];
            for (let r = 0; r < 4; r += 1) {
              pts.push({ x: hullApprox.data32S[r * 2] ?? 0, y: hullApprox.data32S[r * 2 + 1] ?? 0 });
            }
            consider(pts);
          }
        } finally {
          hullApprox.delete();
        }
      } finally {
        hull.delete();
      }
      // Tafsir 3: persegi panjang minimal yang melingkupi kontur.
      const rect = cv.minAreaRect(contour);
      const box = cv.RotatedRect.points(rect);
      const boxPts: Point[] = [];
      for (let i = 0; i < 4; i += 1) {
        boxPts.push({ x: box[i]?.x ?? 0, y: box[i]?.y ?? 0 });
      }
      consider(boxPts);
    }
    const quad = bestQuad;

    if (!quad) return fallback(dataUrl, `Area nota tidak terdeteksi (${lastReason})`);

    const padded = padQuad(quad, w, h);
    const [tl, tr, br, bl] = padded;
    const widthTop = dist(tl, tr);
    const widthBottom = dist(bl, br);
    const heightRight = dist(tr, br);
    const heightLeft = dist(tl, bl);
    const outW = Math.max(1, Math.round(Math.max(widthTop, widthBottom)));
    const outH = Math.max(1, Math.round(Math.max(heightRight, heightLeft)));

    const srcPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
      tl.x, tl.y, tr.x, tr.y, br.x, br.y, bl.x, bl.y,
    ]);
    const dstPts = cv.matFromArray(4, 1, cv.CV_32FC2, [
      0, 0, outW, 0, outW, outH, 0, outH,
    ]);
    let transform: CvModule | null = null;
    try {
      transform = cv.getPerspectiveTransform(srcPts, dstPts);
      warped = new cv.Mat();
      const dsize = new cv.Size(outW, outH);
      cv.warpPerspective(src, warped, transform, dsize, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(255, 255, 255, 255));
      cv.imshow(canvas, warped);
    } finally {
      srcPts.delete();
      dstPts.delete();
      if (transform) transform.delete();
    }
    // Canvas sekarang berisi hasil warp — ubah ukuran canvas dulu bila
    // imshow menggambar di ukuran lama (canvas sudah w x h; warp bisa
    // lebih kecil — potong dengan menggambar ulang ke canvas baru).
    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return fallback(dataUrl, 'Canvas 2D tidak tersedia');
    outCtx.drawImage(canvas, 0, 0, outW, outH);
    return { dataUrl: outCanvas.toDataURL('image/jpeg', AUTOCROP_JPEG_QUALITY), cropped: true };
  } catch (e) {
    return fallback(dataUrl, e instanceof Error ? e.message : 'Deteksi area nota gagal');
  } finally {
    for (const m of [src, gray, blurred, edges, contours, hierarchy, warped]) {
      try {
        m?.delete();
      } catch {
        // Abaikan — pembersihan best-effort.
      }
    }
  }
}
