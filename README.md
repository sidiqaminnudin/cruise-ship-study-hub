# 🚢 Cruise Ship Study Hub

Aplikasi belajar full-stack untuk persiapan karier kapal pesiar — materi, flashcard, quiz, final exam, dan simulasi interview. Backend **Express + SQLite** dengan login **bcrypt** dan progress tersimpan **per akun di server**.

## Fitur
- 🔐 **Login multi-akun** — password di-hash bcrypt, sesi via cookie HttpOnly bertanda tangan HMAC
- 💾 **Progress per akun di server (SQLite)** — topik selesai, flashcard "known", riwayat ujian, streak harian
- 📊 **Final exam nyata** — skor, status lulus (≥70%), skor per bagian, review jawaban, riwayat attempt
- 🃏 Flashcard dengan penanda "Got it" yang tersimpan
- ⏱️ Timer interview dengan durasi pilihan (1/2/3 menit)
- 🌙 Dark mode, ukuran teks, preferensi tersimpan di profil server

## Menjalankan
```bash
npm install
npm start        # → http://localhost:3000
npm run dev      # mode watch
```

Variabel lingkungan (opsional): `PORT`, `SESSION_SECRET` (wajib diset di produksi), `DB_FILE`.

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

> Catatan: prototype-grade — untuk produksi set `SESSION_SECRET`, gunakan HTTPS, dan rate-limit endpoint login.

