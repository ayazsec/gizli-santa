# Gizli Santa

22 nəfərlik dost qrupu üçün şifrəli Secret Santa: statik sayt + Supabase (RPC, edge function `draw`).
Hər kəs adını və parolunu özü yazır; nəticə hər kəsin açıq açarı ilə şifrələnir, yalnız sahibi aça bilir.

- `index.html` / `app.js`: oyunçu səhifəsi; `admin.html` / `admin.js`: təşkilatçı
- `lib/santa.js`: püşk (Fisher–Yates + rədd etmə, uniform derangement) və kriptoqrafiya; testlər `cd lib && node --test`
- `supabase/migrations/`: sxem və RPC-lər; `supabase/functions/draw/`: püşk funksiyası
