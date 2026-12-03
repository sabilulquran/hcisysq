/**
 * Memperbaiki fixture foto Kartu Pegawai.
 *
 * Baris `employee_card_photos` yang ada berisi ciphertext sepanjang 24 byte: itu
 * bukan gambar terenkripsi, hanya isian penanda. Akibatnya `decryptSecret` gagal
 * dan tiga rute menjawab 500 — cetak kartu admin, kartu di portal pegawai, dan
 * halaman cek publik. Jadi ini cacat data uji, bukan cacat aplikasi.
 *
 * Di sini gambarnya dibuat sungguhan (PNG abu-abu polos yang dibangun byte demi
 * byte, tanpa wajah siapa pun), lalu dienkripsi memakai rutin dan kunci yang sama
 * dengan yang dipakai API saat mengunggah.
 *
 *   node --env-file=apps/api/.env.uji apps/web/uji/benih-foto-kartu.mjs
 */
import { createCipheriv, randomBytes } from "node:crypto";
import { deflateSync } from "node:zlib";

import pg from "pg";

const URL_DB = process.env.DATABASE_URL ?? "";
if (!/\/hcis_uji$/.test(URL_DB) || !/127\.0\.0\.1:55432/.test(URL_DB)) {
  throw new Error("Menolak menulis: DATABASE_URL bukan database uji loopback.");
}
const KUNCI = process.env.AUTH_ENCRYPTION_KEY;
if (!KUNCI) throw new Error("AUTH_ENCRYPTION_KEY tidak ada di env uji.");

/** CRC32 sesuai spesifikasi PNG. */
function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i += 1) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function bagian(tipe, data) {
  const panjang = Buffer.alloc(4);
  panjang.writeUInt32BE(data.length);
  const isi = Buffer.concat([Buffer.from(tipe, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(isi));
  return Buffer.concat([panjang, isi, crc]);
}

/** PNG RGB polos berukuran lebar x tinggi; dibangun sendiri supaya pasti sah. */
function pngPolos(lebar, tinggi, [r, g, b]) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(lebar, 0);
  ihdr.writeUInt32BE(tinggi, 4);
  ihdr[8] = 8;   // kedalaman bit
  ihdr[9] = 2;   // tipe warna: truecolour
  const baris = Buffer.alloc(1 + lebar * 3);
  for (let x = 0; x < lebar; x += 1) {
    baris[1 + x * 3] = r;
    baris[2 + x * 3] = g;
    baris[3 + x * 3] = b;
  }
  const mentah = Buffer.concat(Array.from({ length: tinggi }, () => baris));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    bagian("IHDR", ihdr),
    bagian("IDAT", deflateSync(mentah)),
    bagian("IEND", Buffer.alloc(0)),
  ]);
}

/** Sama dengan encryptSecret di apps/api/src/modules/auth/crypto.ts. */
function enkripsi(teks, kunciHex) {
  const kunci = Buffer.from(kunciHex, "hex");
  if (kunci.length !== 32) throw new Error("AUTH_ENCRYPTION_KEY harus 32 byte.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", kunci, iv);
  const ciphertext = Buffer.concat([cipher.update(teks, "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64url"),
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
  };
}

const png = pngPolos(240, 320, [0xC8, 0xD2, 0xDC]);
const terenkripsi = enkripsi(png.toString("base64"), KUNCI);

const db = new pg.Client({ connectionString: URL_DB });
await db.connect();
try {
  const hasil = await db.query(
    `UPDATE employee_card_photos
        SET content_type = 'image/png', ciphertext = $1, iv = $2, auth_tag = $3
      WHERE id IN (SELECT photo_id FROM employee_cards WHERE photo_id IS NOT NULL)
      RETURNING id`,
    [terenkripsi.ciphertext, terenkripsi.iv, terenkripsi.tag],
  );
  console.log(`foto kartu diperbaiki: ${hasil.rowCount} baris, ${png.length} byte PNG`);
  for (const r of hasil.rows) console.log("  ", r.id);
} finally {
  await db.end();
}
