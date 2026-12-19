# Letting people join over the internet

Out of the box the party only works on your own Wi-Fi, and that's the safest way to
run it. This guide is for when someone can't be in the room: a friend singing along
from another city, or a party split across two houses.

Read the first two sections before you pick a method. Opening the party to the
internet is easy; the part that matters is locking it down first.

## What changes when it's on the internet

The app has no accounts. Two things guard it:

- **The room code** lets someone join as a guest: pick a name, queue songs, cheer and
  vote to skip. It's four letters and it's printed on the TV, so treat it as a door
  code, not a password.
- **The host PIN** lets someone run the party: pause, skip, remove songs, end the
  party.

On your Wi-Fi only people in the house can try either. On the internet, anyone who
has the link can try. A few more things to know:

- **Some things work without the room code.** Anyone who can open the address can:
  - read the list of songs sung so far, with the singers' names (`/api/history`).
    Don't use full names if that bothers you;
  - see the address in the TV's QR code (`/api/join-address`). Unless you set
    `PUBLIC_URL` to the tunnel's address, that's your computer's home network address
    and port, like `http://192.168.1.50:3967`. It isn't reachable from outside, but
    it's still a detail about your network;
  - search the built-in song list (`/api/catalog/search`) and see the server version
    (`/healthz`). Searching YouTube needs someone who has joined;
  - send error reports to the log behind **Copy logs** (`/api/logs`). A browser on
    another site can't, but a script can, a few per minute, so a stranger could add
    junk lines to your log report. Reading the log needs the host.
- **Videos fetched with yt-dlp are served without a code.** If you turned on the
  yt-dlp video fallback (Party tab), anyone who knows a video's id can download the
  copy. Leave it off for an internet party.
- **Wrong-PIN lockouts get shared.** The server slows down PIN guessing per visitor
  address: after 5 wrong PINs that address waits a minute, then two, and so on up to an
  hour. Through a tunnel, every visitor arrives from the tunnel's address, so a
  stranger guessing PINs also locks you out of typing yours. Screens that are already
  unlocked keep working for 12 hours, which is why you unlock them first (below).
- **The traffic passes through a third party** with the methods here. A Cloudflare
  tunnel decrypts it at Cloudflare's edge, like any site behind Cloudflare. Tailscale
  (private or Funnel) carries it encrypted to your computer.

## Lock it down first

Do all of these before you share the link.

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
   Linux, `docker compose up -d` elsewhere). The PIN can't be changed from the app after this,
   only by changing `.env`, and nobody can switch **Ask for the host PIN** off, which
   would otherwise let anyone with the room code open host controls.

2. **Unlock your host screens now.** Press **H** on the TV and enter the PIN, and unlock
   the host page on your phone. They stay unlocked for 12 hours, so a stranger guessing
   PINs can't lock you out mid-party. Then open the **TVs & hosts** tab and tap **Sign
   out every other host**, so only the screens you just unlocked have host controls.

3. **Turn on song approval.** On the host page's **Queue** tab, tick **Approve songs
   before they play**. Songs then wait for you to approve them, so nobody you don't know
   can put something on the TV.

4. **Cap songs per person.** Add `PER_SINGER_LIMIT=3` (or whatever suits you) to `.env`
   so one person can't fill the queue.

5. **Leave the yt-dlp options off.** On the Party tab, keep the video fallback,
   **Play songs through yt-dlp first** and **Search YouTube without a key** switched
   off. The first two put downloaded copies on the server, and those are served
   without a code.

6. **Share the link privately.** Send it to the people you want, in a private chat.
   Don't post it anywhere public.

## Pick a method

| Method                                                                | Who can open it        | Setup                                | Address                       |
| --------------------------------------------------------------------- | ---------------------- | ------------------------------------ | ----------------------------- |
| [Tailscale, private](#tailscale-private-only-invited-people)          | Only people you invite | Each remote guest installs Tailscale | Stays the same                |
| [Cloudflare quick tunnel](#cloudflare-quick-tunnel-public-no-account) | Anyone with the link   | One command, no account              | New random address every time |
| [Tailscale Funnel](#tailscale-funnel-public-fixed-address)            | Anyone with the link   | Tailscale on the server only         | Stays the same                |

If your remote guests are a handful of people who don't mind installing an app,
choose private Tailscale: the party never becomes public at all. For a one-off night,
the Cloudflare quick tunnel is the quickest.

**Don't forward a port on your router.** It sends the party over plain HTTP (your PIN
included), exposes your home address, and stays open until you remember to close it.
The methods here encrypt the traffic (the two public ones with HTTPS, private
Tailscale inside its own encrypted network, though the address still starts with
`http://`), and you can switch them off when the party ends.

### Tailscale, private: only invited people

[Tailscale](https://tailscale.com/) puts your devices on a private network that works
across the internet. The party stays invisible to everyone else.

1. Install Tailscale on the server computer and sign in.
2. In the Tailscale admin console, open **Machines**, find the server and use **Share**
   to invite each remote guest by email. They install Tailscale on their phone and
   accept the invite.
3. Remote guests open `http://<the server's Tailscale address>:3967/?room=CODE`. The
   address is the `100.x.y.z` number shown for the server in Tailscale.

**Sharing a machine shares all of it, not just the party.** Anyone you share it with
can reach every service that computer offers on its Tailscale address: file shares,
remote desktop, other apps. Either use a computer that runs nothing else, or limit
what shared users can reach to port 3967 with Tailscale's access rules (ACLs) in the
admin console. Check those rules before you send the first invite.

The QR code on the TV still points to your Wi-Fi address, which is right for the
people in the room. Send remote guests the Tailscale link instead.

### Cloudflare quick tunnel: public, no account

A quick tunnel gives you a temporary `https://<random-words>.trycloudflare.com`
address that leads to your server. No account or domain needed. You already have
Docker, so run Cloudflare's connector with it, on the server computer:

```bash
# Windows or macOS (Docker Desktop):
docker run --rm cloudflare/cloudflared tunnel --url http://host.docker.internal:3967

# Linux:
docker run --rm --add-host host.docker.internal:host-gateway cloudflare/cloudflared tunnel --url http://host.docker.internal:3967
```

After a few seconds it prints the address in a box. Add `/?room=CODE` with your room
code and send that to your guests. If you'd like the QR code on the TV to show the
internet address too, set `PUBLIC_URL=https://<random-words>.trycloudflare.com` in
`.env` and restart the server. Then everyone, including the people in the room, goes
through the tunnel, so the party stops working for them too if it drops. Put
`PUBLIC_URL` back afterwards (see [After the party](#after-the-party)).

The tunnel lasts as long as that window stays open. Press **Ctrl+C** to close it. Next
time you'll get a different address. Cloudflare doesn't promise uptime for quick
tunnels, which is fine for a party but not for something you leave running.

**Want a fixed address and a login screen?** If you own a domain on Cloudflare, a
[named Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/get-started/) gives
you a permanent address like `karaoke.example.com`, and Cloudflare Access can ask
every visitor to confirm their email before they reach the party. That's the
strongest lock of all the options here, and it takes about half an hour to set up.

### Tailscale Funnel: public, fixed address

[Funnel](https://tailscale.com/docs/reference/tailscale-cli/funnel) publishes one port of a Tailscale
machine at `https://<machine-name>.<your-tailnet>.ts.net`. Guests don't need
Tailscale. On the server computer, with Tailscale installed and signed in:

```bash
tailscale funnel 3967
```

The first time, it gives you a link to turn Funnel on for your account; open it,
approve, and run the command again. It then prints the public address. Add
`/?room=CODE` and share it. Press **Ctrl+C** to stop. (`tailscale funnel --bg 3967`
keeps it running in the background, even after a reboot, until you run
`tailscale funnel reset`.)

## If someone misbehaves

- **A guest you don't want:** on the host page's **Party** tab, **Remove** them. Their
  songs come off and their phone is signed out. They can join again as someone new
  while they still have the room code, so if they keep coming back, end the party with
  a new room code (below) and send the new link only to the people you want.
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

- **Close the tunnel:** Ctrl+C in its window, or `tailscale funnel reset` if you
  ran Funnel in the background. For private Tailscale, remove the shares you don't need.
- **Put `PUBLIC_URL` back** if you pointed it at the tunnel. Otherwise the TV's QR code
  keeps sending phones to an address that no longer exists. On Windows, delete the
  `PUBLIC_URL` line from `.env` and run `start-windows.cmd` again: it writes your Wi-Fi
  address back. Elsewhere, set it to `http://<your computer's Wi-Fi address>:3967` and
  restart the server.
- **End the party with a new room code:** host page, **Party** tab, **End the party**,
  and tick **Start the next party with a new room code**. Anyone who saved tonight's link
  can't walk back in. (This doesn't work if you pinned the code with `ROOM_CODE`.)
- **Changed your mind about the PIN?** Make a new hash, replace `ADMIN_PIN_HASH` in
  `.env` and restart. Screens already unlocked stay unlocked, so also tap **Sign out
  every other host** on the **TVs & hosts** tab.

## If it doesn't work

- **The page loads but stays on "Connecting to the party…".** The server only accepts
  live connections whose browser address matches the `Host` (or `X-Forwarded-Host`)
  header it receives, and it needs WebSockets passed through. Cloudflare tunnels and
  Tailscale Funnel do both by default. If you put another proxy in front, see
  [Reverse proxies](../DOCKER.md#reverse-proxies).
- **"Too many wrong PINs".** Someone (maybe you) typed the PIN wrong too many times, and
  through a tunnel that counts for everyone. Wait it out, or use a screen that's already
  unlocked.
- **The tunnel command can't reach the server.** Check the server answers on the same
  computer: open `http://localhost:3967/healthz` in a browser. If you changed
  `KARAOKE_PORT`, use that port in the tunnel command.
