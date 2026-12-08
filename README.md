# 🚢 Cruise Ship Study Hub

Aplikasi belajar full-stack untuk persiapan karier kapal pesiar — materi, flashcard, quiz, final exam, dan simulasi interview. Backend **Express + SQLite** dengan login **bcrypt** dan progress tersimpan **per akun di server**.

## Fitur
- 🔐 **Login multi-akun** — password di-hash bcrypt, sesi via cookie HttpOnly bertanda tangan HMAC
- 💾 **Progress per akun di server (SQLite)** — topik selesai, flashcard "known", riwayat ujian per role, penguasaan pertanyaan interview (`ivScores`), riwayat rapor *5-Q Mock Interview* (`ivSessions`), & streak harian
- 📚 **85 Topik Materi Kapal Pesiar (USPH / VSP / STCW / MARPOL)** — General (18), Storekeeper (30), Galley Steward (17), dan Laundry (20)
- 🃏 **44 Flashcards terfilter per Role** — filter *My role (General + Role)* / per departemen + mode *Unlearned only*
- 📊 **54 Soal Quiz & Final Exam per Role** — *Shuffle Q & A*, 22 soal ujian per role (`6 General + 16 Role`), status lulus (≥70%), skor per bagian, review jawaban, & riwayat attempt
- 🎙️ **27 Skenario Simulasi Interview AI + 5-Question Mock Interview** — filter per role (11 soal *General + Role*), filter *Needs practice only* & *Shuffle*, mode **5-Q Agency Screening Mock Interview** beruntun dengan **Final Hire-Readiness Report**, **Recruiter Follow-Up Probe** interaktif 2 arah (rekam suara / ketik + bonus skor), tombol audio pelafalan TTS di tiap *Useful Phrase* & *Model Answer*, serta *Offline SOP Coach fallback* otomatis saat 9Router sedang tidak aktif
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
| GET/POST | `/api/ai/config` | Baca/simpan konfigurasi 9Router (`baseUrl`,`apiKey`,`model`,`ttsVoice`) (auth) |
| GET | `/api/ai/status` | Cek status koneksi & model 9Router (auth) |
| POST | `/api/interview/tts` | Neural TTS suara pewawancara via 9Router `/v1/audio/speech` (auth) |
| POST | `/api/interview/evaluate` | Evaluasi rekaman audio / teks jawaban interview via 9Router AI (auth) |

> Catatan: prototype-grade — untuk produksi set `SESSION_SECRET`, gunakan HTTPS, dan rate-limit endpoint login.

