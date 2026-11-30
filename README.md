# Gizli Santa 🎁

A Secret Santa draw for a group of 22 friends — where **nobody can peek**, not even the person who runs it.

> *Gizli Santa* is Azerbaijani for "Secret Santa". The UI is in Azerbaijani.

**▶ Live demo: [ayazsec.github.io/gizli-santa](https://ayazsec.github.io/gizli-santa/)** — tap any name, password `santa2026`, then hold the wax seal. Our real game is over; its data was deleted and replaced with eight demo players.

<table>
  <tr>
    <td><img src="docs/1-qosul.png" alt="Joining: type your name and a password" width="240"></td>
    <td><img src="docs/2a-zerf.png" alt="Your sealed envelope after the draw" width="240"></td>
    <td><img src="docs/2b-zerf-acildi.png" alt="Hold the wax seal and the envelope opens" width="240"></td>
  </tr>
  <tr>
    <td align="center">Join with a name and password</td>
    <td align="center">After the draw: a sealed envelope</td>
    <td align="center">Hold the seal → it opens</td>
  </tr>
</table>

## Why we built it

This December our friend group decided to do Secret Santa: everyone draws one person and buys them a gift. We wanted an app for it, and every option let us down:

- the good ones were **paid**;
- the free ones had a funny loophole: **watch an ad, and you can see who drew whom** — which kills the whole game.

So we made our own over one evening. The rules were simple:

1. Everyone gets exactly one person, never themselves, and everyone receives exactly one gift.
2. Nobody can see anyone else's result. Not the friends, not the database, **not the organizer** (I was playing too).
3. No app to install, no accounts: a link in the WhatsApp group, a name, a password, done.

It worked: the group joined in one evening, the draw itself takes about a second, and everyone opened their envelope on their own phone.

## How to play

**Players**

1. Open the link, type your name the way the group knows you, choose a password. Your phone will offer to save it.
2. Wait for the draw.
3. Open the same link, type your name and password. An envelope appears; **press and hold the wax seal** until the ring fills — the envelope opens and shows your person. It hides itself after 30 seconds.

**Organizer**

<img src="docs/3-admin.png" alt="Organizer page: who has joined, remove, draw" width="240" align="right">

- `admin.html` with the admin key shows **who has joined** — names only, never results.
- Remove a duplicate or a prank entry before the draw.
- When everyone is in, press **Püşkü at** ("Draw"). Registration closes.
- If the draw ever has to be cancelled, a new draw is shown to everyone as "draw #2", so a quiet re-roll is impossible.

<br clear="right">

## How the draw works

**The maths.** A valid Secret Santa is a *derangement*: a shuffle where nobody lands on themselves. For 22 people there are

**D(22) = 413,496,759,611,120,779,881** valid draws,

and we pick one of them **uniformly at random**: a Fisher–Yates shuffle, thrown away and redone if anyone got themselves (about 1 in e ≈ 37% of shuffles succeed, so ~2.7 tries on average). Randomness comes from `crypto.getRandomValues` with rejection sampling, so there is no modulo bias. Each person has the same 1/21 chance of drawing any specific friend.

We deliberately did **not** use Sattolo's algorithm (one big circle). It looks elegant, but it leaks: if you drew Leyla, you would know for sure that Leyla did *not* draw you. With a uniform derangement that guess is no better than chance.

**The secrecy.**

```
 player's browser                     Supabase                         
 ┌──────────────────────┐  register   ┌───────────────────────────────┐
 │ makes an RSA key pair│────────────▶│ public key                     │
 │ wraps the private key│  (no reads  │ wrapped private key            │
 │ with your password   │   of tables)│ bcrypt(password)               │
 └──────────────────────┘             │                                │
                                      │ edge function `draw`:          │
                                      │  derangement → encrypt each    │
                                      │  result with the giver's       │
                                      │  public key → store only the   │
                                      │  ciphertext, forget the map    │
 ┌──────────────────────┐   login     │                                │
 │ unwraps the key with │◀────────────│ your ciphertext + wrapped key  │
 │ your password,       │             │ (only after the password       │
 │ decrypts your result │             │  check, 5 tries → 15 min lock) │
 └──────────────────────┘             └───────────────────────────────┘
```

- Each player's browser creates its own **RSA-OAEP-2048** key pair. The private key is wrapped with the player's password (**PBKDF2-SHA256, 600,000 rounds → AES-256-GCM**) before it leaves the phone.
- The draw runs in a server function. It encrypts "who you give a gift to" with **your** public key and stores only that ciphertext. The plain map is never written anywhere.
- Every ciphertext is exactly 256 bytes, so even the length of a name does not leak.
- The database tables cannot be read from outside at all; the site talks to a handful of small functions, each with its own checks.

Full threat model and known weak spots: **[SECURITY.md](SECURITY.md)**.

## The journey

- **v1 — organizer adds names.** The first version had the organizer type in every name; each player picked theirs and set a 6-digit PIN. It passed the tests, but before sharing it I changed course: it meant typing 22 names by hand, and a 6-digit PIN is a small search space.
- **v2 — join yourself.** This is the version the group used: everyone types their own name and a real password. The admin page became read-only (who joined, remove a duplicate, draw). Names are matched case-insensitively, so "Elvin" and "elvin" are the same person.
- **Going live** taught two Supabase lessons: new projects use non-JWT API keys (`sb_publishable_…`), so the key goes only in the `apikey` header; and the API refuses a `DELETE` without a `WHERE` clause (`safeupdate`), which silently broke the first draw until the function returned a readable error.
- **After the game** a friend ran a white-box pentest on the live site. He pulled the player list from the API (public by design — it's on the page anyway) and pointed out a real weakness: typing someone's name with five wrong passwords locks them out for 15 minutes. That is documented as a known issue below; the fix is planned for next year's draw.

## Testing

- `cd lib && node --test` — the draw and crypto module: every size from 2 to 30 people, 200,000 draws of 22 people (no self-draws; every pair within ±5σ of 1/21; χ² = 361 for 440 degrees of freedom), all 9 derangements of 4 people equally likely, an unbiased `randomInt`, and the full encrypt / wrap / unwrap / wrong-password round trip.
- **Live end-to-end** against the real database before sharing the link: 22 test players registered, the draw ran, all 22 envelopes opened, every person received exactly one gift and nobody drew themselves. Also checked: tables refuse direct reads, a second draw is refused, a wrong admin key is refused, a duplicate name (different case) is refused, registration closes after the draw, five wrong passwords lock the account. Test data was removed afterwards.

## Known limitations

- **Honest organizer.** Whoever owns the database could change the draw function and log the map. The design prevents *accidental* peeking and peeking by players; it can't stop a deliberately malicious owner. Fully trustless Secret Santa protocols exist (mental-poker style), but they need every player online for several rounds — not realistic for a WhatsApp group.
- **Lockout as denial of service.** The lock counts per name, so anyone can lock a player for 15 minutes; the organizer can unlock them from the admin page.
- **Password spraying.** Trying a few common passwords against every name stays under the per-name lock. A weak password can be guessed this way — it reveals only that one player's own envelope, not the map.
- Player names are public by design (you can see who has joined).

## Run your own

1. Create a Supabase project. In the SQL editor run `supabase/migrations/001_santa.sql`, then `002_ozun_qeydiyyat.sql`.
2. Pick a long random admin key and store only its hash:
   ```sql
   insert into public.game (id, admin_hash)
   values (1, encode(extensions.digest('your-long-random-key', 'sha256'), 'hex'));
   ```
3. Deploy `supabase/functions/draw/index.ts` as an edge function named `draw` and turn **Verify JWT** off (the function checks the admin key itself).
4. Put your project URL and publishable key in `config.js`.
5. Serve the folder as static files (GitHub Pages works). No build step, no dependencies.

**Stack:** plain HTML, CSS and JavaScript modules; Web Crypto; Supabase (Postgres functions with row-level security, a Deno edge function); GitHub Pages.

## How this was built

Built with AI assistance: Claude Code (Anthropic) for the site, the database functions and the integration; Gemini for researching the maths and the threat model; OpenAI Codex for the draw and crypto module and its statistical tests. My part: the idea and the rules (nobody — including me — may see the results), the decision to let everyone register themselves, running the game with 22 friends, and having it pentested afterwards.

## License

[MIT](LICENSE)
