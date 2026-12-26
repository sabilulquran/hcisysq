// ORG-017 Paket 2: menyimpan bagan sebagai berkas gambar dari browser.
//
// Dipisahkan dari komponen supaya bagian yang murni (menyusun SVG) tetap bisa diuji tanpa DOM, dan
// bagian yang menyentuh browser terkumpul di satu tempat. PNG lebih mudah dibagikan lewat pesan;
// bila browser gagal menggambarnya, berkas SVG-nya yang diunduh, bukan tidak terjadi apa-apa.

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Dilepas setelah klik sempat diproses browser.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function downloadChartImage(svg: string, baseName: string): Promise<"png" | "svg"> {
  const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
  try {
    const png = await svgToPng(svg, 2);
    triggerDownload(png, `${baseName}.png`);
    return "png";
  } catch {
    triggerDownload(svgBlob, `${baseName}.svg`);
    return "svg";
  }
}

function svgToPng(svg: string, scale: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const width = Number(/width="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 0);
    const height = Number(/height="(\d+(?:\.\d+)?)"/.exec(svg)?.[1] ?? 0);
    if (!width || !height) {
      reject(new Error("ukuran bagan tidak terbaca"));
      return;
    }
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const context = canvas.getContext("2d");
      if (!context) {
        reject(new Error("canvas tidak tersedia"));
        return;
      }
      context.scale(scale, scale);
      context.drawImage(image, 0, 0);
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("gambar gagal dibuat"))), "image/png");
    };
    image.onerror = () => reject(new Error("gambar gagal dimuat"));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}
