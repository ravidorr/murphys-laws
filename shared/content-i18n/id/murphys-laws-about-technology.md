---
locale: id
slug: murphys-laws-about-technology
source_file: murphys-laws-about-technology.md
source_hash: 9304bb9f71942550b82554567ba0931e118884d78c2f9ba22638e7f7424ac1ad
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Yohanes
native_reviewed_on: 2026-12-03
title: Hukum Murphy tentang Teknologi
description: Hukum Murphy tentang teknologi, perangkat lunak, dan sistem.
---

# Hukum Murphy tentang teknologi

Teknologi memberi Hukum Murphy lebih banyak tempat untuk bersembunyi. Kegagalan bisa bermula dari kode, konfigurasi, dependensi, perangkat keras, jaringan, izin, atau dokumentasi.

## Pola umum dalam teknologi

- Lingkungan yang berfungsi secara lokal bukan lingkungan tempat aplikasi diterapkan.
- Bug hilang selama ada yang mengamati.
- Migrasi berhasil sampai rencana pemulihan diperlukan.

## Hukum terkenal yang ditemui setiap insinyur

- **Hukum Hofstadter.** Pekerjaan selalu memakan waktu lebih lama daripada yang Anda perkirakan, bahkan ketika Anda sudah memperhitungkan Hukum Hofstadter. Inilah jawaban standar terhadap perkiraan yang optimistis.
- **Aturan sembilan puluh–sembilan puluh.** Sebanyak 90 persen pertama kode memakan 90 persen pertama waktu. Sisanya yang 10 persen memakan 90 persen waktu yang lain. Aturan ini dikaitkan dengan Tom Cargill dari Bell Labs.
- **Hukum Brooks.** Menambah orang ke proyek perangkat lunak yang sudah terlambat membuatnya makin terlambat. Orang baru perlu orientasi dan menambah beban komunikasi.
- **Hukum Conway.** Organisasi merancang sistem yang mencerminkan struktur komunikasinya sendiri. Melvin Conway menjelaskannya pada 1968.

## Mengapa teknologi gagal dengan cara ini

Sistem rumit sering gagal di titik sambungnya. Setiap komponen bisa berfungsi dengan benar saat berdiri sendiri, tetapi interaksi antara dua komponen bisa bermasalah. Konfigurasi yang berubah diam-diam, dependensi tersembunyi, dan prosedur pemulihan yang belum diuji sering luput di antara tim dan alat.

Itu pula yang membuat kegagalannya terasa pribadi. Bagian yang Anda uji berfungsi. Yang rusak justru bagian yang tidak Anda uji atau tidak Anda ketahui.

## Merancang dengan memperhitungkan hal yang tak terelakkan

Sistem teknologi yang baik mengantisipasi kegagalan. Sistemnya membuat kesalahan terlihat, memungkinkan perubahan dibatalkan, dan mendukung pemulihan. Di sini, Hukum Murphy adalah prinsip kerja, lebih dari sekadar pesimisme.

- Uji pemulihannya juga, bukan hanya pencadangannya.
- Pastikan penerapan bisa dibatalkan dan latih prosedur untuk kembali ke versi sebelumnya.
- Pasang peringatan untuk gejala yang dirasakan pengguna, bukan hanya penyebab yang sudah diperkirakan.
- Catat asumsi di balik setiap perkiraan agar bisa dipertanyakan.

Cara berpikir yang sama berlaku untuk perencanaan. [Panduan manajemen proyek](/murphys-law-project-management) menunjukkan cara menganggarkan hal tak terduga. [Kalkulator Hukum Sod](/calculator/sods-law) membantu Anda menguji bagaimana urgensi, kerumitan, dan keterampilan mengubah kemungkinan suatu tugas berantakan.

## Lanjutkan menjelajah

- [Contoh teknologi](/examples/tech)
- [Hukum Murphy tentang teknologi](/category/murphys-technology-laws)
- [Kalkulator Hukum Sod](/calculator/sods-law)
