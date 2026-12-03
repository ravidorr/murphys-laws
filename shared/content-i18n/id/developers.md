---
locale: id
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Yohanes
native_reviewed_on: 2026-12-03
title: Untuk pengembang
description: REST API, server MCP, SDK TypeScript, CLI, dan umpan yang dapat dibaca mesin untuk Murphy's Law Archive.
---

# Untuk pengembang

Murphy's Law Archive menyediakan REST API gratis, SDK TypeScript, antarmuka baris perintah (CLI), server MCP bagi agen AI, dan umpan yang dapat dibaca mesin. Integrasikan {{ARCHIVE_SIZE}} hukum ke dalam aplikasi, bot, dan alur kerja Anda tanpa kunci API.

## Server MCP

Server [Model Context Protocol](https://modelcontextprotocol.io) (MCP) memungkinkan agen AI dan alat berbasis LLM mengakses Hukum Murphy secara langsung. Pasang dengan satu perintah:

```
npx murphys-laws-mcp
```

### Konfigurasi Claude Desktop

Tambahkan ini ke berkas konfigurasi Claude Desktop Anda (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "murphys-laws": {
      "command": "npx",
      "args": ["-y", "murphys-laws-mcp"]
    }
  }
}
```

Selesai. Tanpa kunci API, tanpa basis data, tanpa pengaturan tambahan.

### Alat yang tersedia

- `search_laws`: Cari hukum menurut kata kunci, dengan filter kategori opsional
- `get_random_law`: Ambil satu entri Hukum Murphy secara acak
- `get_law_of_the_day`: Ambil hukum pilihan hari ini (berganti setiap hari)
- `get_law`: Ambil hukum tertentu berdasarkan ID
- `list_categories`: Tampilkan semua kategori beserta slug dan jumlah hukumnya
- `get_laws_by_category`: Jelajahi hukum dalam kategori tertentu
- `submit_law`: Kirim hukum baru untuk ditinjau

[Lihat di npm](https://www.npmjs.com/package/murphys-laws-mcp) · [Kode sumber di GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli` membungkus REST API agar Anda bisa mencari, melihat, atau mengirim hukum dari terminal. Gunakan untuk membuat skrip, alias shell, atau sekadar penyemangat saat penerapan.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

Opsi global mencakup `--json` untuk keluaran yang dapat dibaca mesin, `--base-url` untuk mengarah ke server lokal atau server yang Anda kelola sendiri, dan `--user-agent` untuk menimpa nilai bawaan.

[Lihat di npm](https://www.npmjs.com/package/murphys-laws-cli) · [Kode sumber di GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## SDK TypeScript

`murphys-laws-sdk` adalah klien kecil dengan dukungan tipe untuk REST API. Klien ini tidak punya dependensi saat dijalankan, memakai `fetch` bawaan platform, dan menyertakan tipe ESM.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Lihat di npm](https://www.npmjs.com/package/murphys-laws-sdk) · [Kode sumber di GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

REST API gratis dan tidak memerlukan autentikasi untuk titik akhir baca. Titik akhir JSON mengembalikan JSON, sedangkan umpan dan gambar Open Graph memakai jenis media standar masing-masing. Semua titik akhir berversi berada di bawah `/api/v1/` dan bersifat stabil.

**URL dasar:** `https://murphys-laws.com`

| Metode | Titik akhir pilihan | Deskripsi |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Tampilkan daftar dan cari hukum. Parameter: `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Ambil satu hukum beserta kredit dan kategorinya |
| GET | `/api/v1/laws/random` | Ambil satu hukum yang sudah terbit secara acak |
| GET | `/api/v1/law-of-day` | Hukum pilihan hari ini (dipilih setiap hari berdasarkan popularitas) |
| GET | `/api/v1/categories` | Semua kategori beserta jumlah hukum |
| GET | `/api/v1/categories/:id` | Detail satu kategori |
| POST | `/api/v1/laws` | Kirim hukum baru untuk ditinjau |

### Contoh

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Klien berbasis skrip sebaiknya mengirim `User-Agent` yang informatif. User-Agent yang generik atau kosong bisa dikenai batas laju yang lebih ketat.

[Lihat spesifikasi OpenAPI](/openapi.json) · [Dokumentasi API lengkap](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Umpan

Berlangganan hukum baru dalam format umpan standar:

- [RSS 2.0](/api/v1/feed.rss): Hukum terbaru dan Hukum Hari Ini
- [Atom 1.0](/api/v1/feed.atom): Hukum terbaru dan Hukum Hari Ini

## Sematkan hukum

Tampilkan satu hukum di situs Anda dengan sebuah iframe. Menu Bagikan dari setiap hukum punya tombol “Salin kode sematan”. Anda juga bisa membuat cuplikan kodenya sendiri:

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Gunakan `https://murphys-laws.com/embed/law-of-day` untuk menampilkan Hukum Hari Ini, yang berganti setiap hari. Kartu tersebut menautkan kembali ke arsip dan tidak diindeks oleh mesin pencari.

### oEmbed

Situs yang mendukung oEmbed (WordPress, Notion, Slack, dan lainnya) bisa menampilkan URL hukum sebagai kartu yang sama. Titik akhir dicantumkan di halaman hukum, atau bisa Anda panggil langsung:

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

Titik akhir ini hanya mengembalikan JSON dan menerima `maxwidth` serta `maxheight`. Responsnya `400` jika URL bukan halaman hukum, `404` jika hukumnya tidak dikenal, dan `501` untuk `format=xml`.

## Sumber daya yang dapat dibaca mesin

Berkas ini membantu perayap AI, mesin pencari, dan alat pengembang memahami situs:

- [llms.txt](/llms.txt): Referensi ringkas bagi agen AI
- [llms-full.txt](/llms-full.txt): Referensi API lengkap beserta contoh dan semua slug kategori
- [openapi.json](/openapi.json): Spesifikasi OpenAPI 3.0.3
- [robots.txt](/robots.txt): Aturan untuk perayap dan bot AI

## Versi dan stabilitas

`/api/v1/` bersifat stabil. Kami tidak akan mengganti nama atau menghapus bidang yang sudah ada, ataupun mengubah makna respons dengan cara yang merusak kompatibilitas. Perubahan yang tidak kompatibel akan dirilis dengan awalan baru, misalnya `/api/v2/`. Penghentian dukungan diumumkan melalui header respons `Deprecation` dan `Sunset`. Penambahan, seperti bidang opsional, titik akhir, atau header baru, dapat dilakukan kapan saja dalam `/api/v1/`.

## Batas laju permintaan

**Permintaan baca** (GET) saat ini tidak dibatasi. Jadikan header respons `X-RateLimit-*` sebagai acuan dan hindari menanamkan angka tersebut langsung di kode.

**Permintaan tulis** dibatasi per alamat IP untuk mencegah penyalahgunaan:

- Kiriman hukum: 3 per menit
- Suara: 30 per menit

Respons untuk permintaan tulis menyertakan `X-RateLimit-Limit`, `X-RateLimit-Remaining`, dan `X-RateLimit-Reset` agar klien bisa mengurangi laju permintaan sebelum mencapai batas. Jika batas terlampaui, API mengembalikan `429 Too Many Requests` dengan header `Retry-After`.
