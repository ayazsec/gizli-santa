# Security

Gizli Santa is a party game, not a bank — but the one promise it makes ("nobody can see who drew whom") is taken seriously.

## Threat model

| Party | Can | Cannot |
| --- | --- | --- |
| Anyone with the link | see who has joined; register (until the draw); try to log in as a name | read any table; see anyone's result; run the draw or any admin action |
| A player | open **their own** envelope with their password | open anyone else's envelope (it is encrypted to another key) |
| Someone who knows a player's password | open that one player's envelope | learn the rest of the map |
| The organizer (admin key) | see who joined, remove an entry, run or cancel the draw, unlock a locked player | see any result through the app or the database |
| The database owner | read stored public keys, wrapped keys, bcrypt hashes and ciphertexts | read results without a player's password; **but** could deploy a modified draw function — see "Honest organizer" |

## Design

- **Draw:** uniform random derangement (Fisher–Yates + rejection), randomness from `crypto.getRandomValues` with rejection sampling (no modulo bias). Runs in the `draw` edge function, only with the admin key, only once per registration phase; it needs at least 3 players.
- **Per-player keys:** RSA-OAEP-2048 (SHA-256), generated in the player's browser. Each result is encrypted to the giver's public key; every ciphertext is 256 bytes, so name lengths don't leak. The plain map exists only in the function's memory during the draw.
- **Private key at rest:** wrapped with the player's password — PBKDF2-SHA256 (600,000 iterations, 16-byte salt) → AES-256-GCM (12-byte IV). Unwrapped only in the browser.
- **Password check:** bcrypt (cost 10) on the server; 5 wrong attempts lock that name for 15 minutes. The wrapped key and ciphertext are returned only after a correct password.
- **Database access:** row-level security on, all table privileges revoked from the public roles. The site can call only `santa_state`, `santa_register`, `santa_login` and `santa_admin`; all are `security definer` functions with a fixed `search_path`. The functions the draw needs (`santa_pubkeys`, `santa_store_draw`) are executable by the service role only, and both check the admin key again.
- **Admin key:** a long random key; the database stores only its SHA-256 hash.
- **Transparency:** the draw counter is public — a cancelled and repeated draw shows up as "draw #2" for everyone.

## Known issues

| Issue | Impact | Mitigation now | Planned fix |
| --- | --- | --- | --- |
| Lockout counts per name (found by a friend's pentest) | anyone can keep a player locked out of their envelope (15 min at a time) | the organizer can unlock from the admin page | count failures per client as well as per name; shorter lock with backoff |
| Password spraying | a few common passwords tried across all names stay under the per-name lock; a weak password can be guessed | 6-character minimum | block common passwords at registration; a global rate limit |
| Honest organizer | a malicious database owner could deploy a draw function that logs the map | none (out of scope for a friends' game) | fully trustless protocols exist but need every player online for several rounds |
| Weak passwords vs. the database owner | bcrypt hashes and wrapped keys can be attacked offline by whoever owns the database | slow hashing (bcrypt, PBKDF2 600k) | encourage longer passphrases |

## Reporting

Found something? Open an issue. For anything sensitive, describe it without a working exploit and I'll get in touch.
