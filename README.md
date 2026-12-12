# 🚢 Cruise Ship Study Hub

Aplikasi belajar full-stack untuk persiapan karier kapal pesiar — materi, flashcard, quiz, final exam, dan simulasi interview. Backend **Express + SQLite** dengan login **bcrypt** dan progress tersimpan **per akun di server**.

## Fitur
- 🔐 **Login multi-akun** — password di-hash bcrypt, sesi via cookie HttpOnly bertanda tangan HMAC
- 💾 **Progress per akun di server (SQLite)** — topik selesai, flashcard "known", riwayat ujian per role, penguasaan pertanyaan interview (`ivScores`), riwayat rapor *5-Q Mock Interview* (`ivSessions`), & streak harian
- 📚 **85 Topik Materi Kapal Pesiar (USPH / VSP / STCW / MARPOL)** — General (18), Storekeeper (30), Galley Steward (17), dan Laundry (20)
- 🃏 **44 Flashcards terfilter per Role** — filter *My role (General + Role)* / per departemen + mode *Unlearned only*
- 📊 **54 Soal Quiz & Final Exam per Role** — *Shuffle Q & A*, 22 soal ujian per role (`6 General + 16 Role`), status lulus (≥70%), skor per bagian, review jawaban, & riwayat attempt
- 📄 **AI Cruise Ship CV Review + Custom CV-to-Interview Generator** — unggah file `.pdf`, `.docx`, `.txt`, foto/gambar CV (`.jpg`/`.png`/`.webp`), atau tempel teks CV; dievaluasi oleh AI + **Cruise Recruiter CV Skill** (`skills/cruise-cv-recruiter/`) berdasarkan standar *manning agency* & *principal* kapal pesiar (kesiapan Bahasa Inggris 100%, angka volume/skala kerja, dokumen pelaut Paspor/BST-STCW/Buku Pelaut, kata kunci USPH/VSP/MARPOL, perbaikan *bullet* `Before → After`), serta otomatis membuat **5–6 pertanyaan interview personal dari CV kandidat** yang muncul di bank soal **Interview**, pembuka **5-Q Mock Interview**, dan konteks penilaian **AI Recruiter**
- 🎙️ **78+ Skenario Simulasi Interview AI Realistis + 5-Question Mock Interview** — bank pertanyaan *agency screening* & *principal interview* kapal pesiar asli (18 *General/HR & Shipboard Life*, 20 *Storekeeper*, 20 *Galley Steward*, 20 *Laundry* + pertanyaan personal dari **My CV**), filter per role & tahapan (*From My CV*, *HR & Ship Life*, *Technical & USPH SOP*, *Scenario & Emergency*), mode **5-Q Agency Screening Mock Interview** dengan **Final Hire-Readiness Report**, **Recruiter Follow-Up Probe** interaktif 2 arah, audio pelafalan Expressive AI TTS, serta *Offline SOP Coach fallback* otomatis
- 🛡️ **Role Admin vs User & Proteksi Kuota Token AI** — hanya akun **Admin** yang dapat melihat dan mengubah konfigurasi API 9Router, kebijakan kuota harian, pengaturan sistem, serta manajemen role pengguna; akun **User biasa** memiliki kuota harian evaluasi AI & Neural TTS, batas durasi rekaman audio, dan batas panjang karakter jawaban yang dilacak di SQLite server
- ⏱️ Timer interview dengan durasi pilihan (1/2/3 menit)
- 🌙 Dark mode, ukuran teks, preferensi tersimpan di profil server

## Menjalankan
```bash
npm install
npm start        # → http://localhost:3000
npm run dev      # mode watch
```

Variabel lingkungan (opsional — lihat `.env.example` atau atur langsung lewat menu **Settings → AI Interview (9Router)** di aplikasi):
- `PORT`, `SESSION_SECRET` (wajib diset di produksi), `DB_FILE`
- `NINEROUTER_BASE_URL` (default `http://127.0.0.1:20128`)
- `NINEROUTER_API_KEY` (API key dari Dashboard 9Router → API Keys)
- `NINEROUTER_MODEL` (default `9router`)
- `NINEROUTER_TTS_VOICE` (default `edge-tts/en-US-AndrewMultilingualNeural`)

## Struktur
```
server.js          Express + API (auth, progress, profile) + SQLite
public/index.html  Frontend single-file (dilayani Express)
materi.txt         Materi sumber
```

## API
| Method | Endpoint | Keterangan |
|---|---|---|
| GET | `/api/session` | Sesi aktif |
| POST | `/api/signup` | Daftar (`name`,`username`,`pass`) |
| POST | `/api/login` | Masuk |
| POST | `/api/logout` | Keluar |
| GET/POST | `/api/progress` | Baca/simpan progress (auth) |
| POST | `/api/profile` | Update profil: `role`,`theme`,`font`,`extra`,`ivDur`,`remind` (auth) |
| GET | `/api/quota` | Ringkasan kuota harian evaluasi AI & Neural TTS user aktif (auth) |
| GET/POST | `/api/ai/config` | Baca/simpan konfigurasi API 9Router (`baseUrl`,`apiKey`,`model`,`sttModel`,`ttsVoice`) (**admin only**) |
| GET | `/api/ai/status` | Cek status koneksi & model 9Router (detail penuh untuk **admin**, ringkasan aman untuk **user**) |
| GET/POST | `/api/admin/settings` | Baca/simpan batas kuota token AI harian & kebijakan sistem user biasa (**admin only**) |
| GET | `/api/admin/users` | Daftar akun, role (`admin`/`user`), & pemakaian kuota AI hari ini (**admin only**) |
| POST | `/api/admin/users/role` | Ubah role akun (`admin` ↔ `user`, anti-*self-demote*) (**admin only**) |
| POST | `/api/admin/users/reset-quota` | Reset pemakaian kuota AI harian satu user atau seluruh user (`*`) (**admin only**) |
| POST | `/api/interview/tts` | Neural TTS suara pewawancara via 9Router `/v1/audio/speech` (auth + kuota harian user) |
| POST | `/api/interview/evaluate` | Evaluasi rekaman audio / teks jawaban interview via 9Router AI (auth + kuota harian user) |

> Catatan: prototype-grade — untuk produksi set `SESSION_SECRET`, gunakan HTTPS, dan rate-limit endpoint login.

