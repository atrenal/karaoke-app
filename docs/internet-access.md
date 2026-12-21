# Letting people join from outside your home

Out of the box the party only works on your own Wi-Fi, and that's the safest way to
run it. This guide is for when someone can't be in the room: a friend singing along
from another city, or a party split across two houses.

The way this guide covers is a private network with
[Tailscale](https://tailscale.com/): only the people you invite can reach the party,
and nobody else on the internet can even see it. Read the first two sections before
you send any invites. Setting it up is easy; the part that matters is locking it down
first.

## What changes when people join from outside

The app has no accounts. Two things guard it:

- **The room code** lets someone join as a guest: pick a name, queue songs, cheer and
  vote to skip. It's four letters and it's printed on the TV, so treat it as a door
  code, not a password.
- **The host PIN** lets someone run the party: pause, skip, remove songs, end the
  party.

On your Wi-Fi only people in the house can try either. Once you share the server, the
people you invite can too, wherever they are. A few more things to know:

- **Some things work without the room code.** Anyone who can reach the server can:
  - read the list of songs sung so far, with the singers' names (`/api/history`).
    Don't use full names if that bothers you;
  - see the address in the TV's QR code (`/api/join-address`), which is your
    computer's home network address and port, like `http://192.168.1.50:3967`;
  - search the built-in song list (`/api/catalog/search`) and see the server version
    (`/healthz`). Searching YouTube needs someone who has joined;
  - send error reports to the log behind **Copy logs** (`/api/logs`). A browser on
    another site can't, but a script can, a few per minute, so someone could add junk
    lines to your log report. Reading the log needs the host.
- **Videos fetched with yt-dlp are served without a code.** If you turned on the
  yt-dlp video fallback (Party tab), anyone who knows a video's id can download the
  copy. Leave it off when people join from outside.
- **Wrong-PIN lockouts can be shared.** The server slows down PIN guessing per visitor
  address: after 5 wrong PINs that address waits a minute, then two, and so on up to an
  hour. Depending on how Docker passes connections on, the server may see several
  visitors as one address, so someone guessing PINs can lock you out of typing yours
  too. Screens that are already unlocked keep working for 12 hours, which is why you
  unlock them first (below).

## Lock it down first

Do all of these before you send the first invite.

1. **Fix the host PIN in the server's settings.** Without a fixed PIN, the first person
   to join becomes host, and anyone can pick the PIN on `/admin` until one is set. Make
   a hash of an 8-digit PIN (it asks you to type it):

   ```bash
   docker run --rm -it karaoke-party node packages/server/scripts/hash-pin.ts
   ```

   Put the line it prints in the `.env` file in the app's folder, inside single
   quotes:

   ```
   ADMIN_PIN_HASH='scrypt$16384$8$1$...'
   ```

   Then restart the server (`start-windows.cmd` on Windows, `./karaoke.sh restart` on
   Linux, `docker compose up -d` elsewhere). The PIN can't be changed from the app
   after this, only by changing `.env`, and nobody can switch **Ask for the host PIN**
   off, which would otherwise let anyone with the room code open host controls.

2. **Unlock your host screens now.** Press **H** on the TV and enter the PIN, and unlock
   the host page on your phone. They stay unlocked for 12 hours, so someone guessing
   PINs can't lock you out mid-party. Then open the **TVs & hosts** tab and tap **Sign
   out every other host**, so only the screens you just unlocked have host controls.

3. **Turn on song approval.** On the host page's **Queue** tab, tick **Approve songs
   before they play**. Songs then wait for you to approve them, so nothing goes on the
   TV without you seeing it first.

4. **Cap songs per person.** Add `PER_SINGER_LIMIT=3` (or whatever suits you) to `.env`
   so one person can't fill the queue.

5. **Leave the yt-dlp options off.** On the Party tab, keep the video fallback,
   **Play songs through yt-dlp first** and **Search YouTube without a key** switched
   off. The first two put downloaded copies on the server, and those are served
   without a code.

## Share the party with Tailscale

[Tailscale](https://tailscale.com/) puts your devices on a private, encrypted network
that works across the internet. The party stays invisible to everyone you haven't
invited. Each remote guest installs the Tailscale app once.

1. Install Tailscale on the server computer and sign in.
2. **Limit what guests can reach** (see the warning below), then, in the Tailscale
   admin console, open **Machines**, find the server and use **Share** to invite each
   remote guest by email. They install Tailscale on their phone and accept the invite.
3. Remote guests open `http://<the server's Tailscale address>:3967/?room=CODE`. The
   address is the `100.x.y.z` number shown for the server in Tailscale. The link starts
   with `http://`, but the traffic is encrypted inside Tailscale's network.

**Sharing a machine shares all of it, not just the party.** Anyone you share it with
can reach every service that computer offers on its Tailscale address: file shares,
remote desktop, other apps. Either use a computer that runs nothing else, or limit
what shared users can reach to port 3967 with Tailscale's access rules (ACLs) in the
admin console. Check those rules before you send the first invite.

The QR code on the TV still points to your Wi-Fi address, which is right for the
people in the room. Send remote guests the Tailscale link instead.

**Why not a public link?** Tools exist that put the party on a public web address
anyone can open, and you can forward a port on your router. This guide leaves them out
on purpose: the room code is four letters printed on the TV, and the app has no
accounts to stop a stranger who gets hold of the link. Port forwarding is worse still:
it sends everything, your PIN included, over plain HTTP and exposes your home address.

## If someone misbehaves

- **A guest you don't want:** on the host page's **Party** tab, **Remove** them. Their
  songs come off and their phone is signed out. They can join again as someone new
  while they still have the room code, so if they keep coming back, end the party with
  a new room code (below) and remove their Tailscale share.
- **Someone has host controls who shouldn't:** on **TVs & hosts**, **Remove host** next
  to their device, or **Sign out every other host**. If they know the PIN, change it
  too (see [After the party](#after-the-party)).
- **Too many songs at once:** tap **Last call** on the Party tab to close the queue to
  new songs; the waiting ones still play.

## Singing from far away

Remote guests can join, queue songs, cheer and vote to skip from their phone, but the
music and lyrics come out of your TV. A few things to know before you promise a
remote duet:

- **They don't hear the song through the app.** They can open the TV link
  (`/tv?room=CODE`) on a laptop to follow the lyrics, but any TV screen other than
  yours is a silent mirror.
- **The easiest setup is a video call.** Point a laptop at the TV (or share the TV
  screen and its sound in the call) and have the remote singer sing into the call.
  They'll be a second or so behind the music, which is fine for a solo and awkward for
  a duet with someone in the room.
- **Scores don't hear anyone.** The score comes from the app and the crowd's cheers,
  not a microphone, so a remote singer is scored the same way as everyone else.

## After the party

- **Remove the shares** you don't need any more in the Tailscale admin console.
- **End the party with a new room code:** host page, **Party** tab, **End the party**,
  and tick **Start the next party with a new room code**. Anyone who saved tonight's link
  can't walk back in. (This doesn't work if you pinned the code with `ROOM_CODE`.)
- **Changed your mind about the PIN?** Make a new hash, replace `ADMIN_PIN_HASH` in
  `.env` and restart. Screens already unlocked stay unlocked, so also tap **Sign out
  every other host** on the **TVs & hosts** tab.

## If it doesn't work

- **The link doesn't open for a remote guest.** Check that Tailscale is switched on
  on their phone and that they accepted the share. Then check the server answers on
  its own computer: open `http://localhost:3967/healthz` in a browser. If you changed
  `KARAOKE_PORT`, use that port in the link. If you limited access with ACLs, make sure
  they allow port 3967.
- **The page loads but stays on "Connecting to the party…".** The server only accepts
  live connections whose browser address matches the `Host` header it receives, and it
  needs WebSockets. A direct Tailscale link does both; if you put a proxy in front, see
  [Reverse proxies](../DOCKER.md#reverse-proxies).
- **"Too many wrong PINs".** Someone (maybe you) typed the PIN wrong too many times.
  Wait it out, or use a screen that's already unlocked.
