# Running it on Windows

The party server runs inside Docker, so on Windows you need Docker Desktop. After the
first setup, starting the party is one double-click.

> **Beta:** the start script hasn't been run on a real Windows PC yet. If it stops with
> an error, the manual route always works: open a terminal in the folder and run
> `docker compose up -d --build`, then set `PUBLIC_URL` as described under
> [Settings](#settings). Please report what went wrong.

## Before you start

- **Windows 10 or 11, 64-bit**, with
  [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed. It's
  free for personal use. The installer sets up WSL 2 if it's missing and may ask you
  to restart.
- **Open Docker Desktop once** and wait until it says **Engine running**. You can skip
  signing in to a Docker account.
- **The same network as the TV and the phones.** This computer, the TV and every
  phone must be on the same Wi-Fi or router. Guest Wi-Fi, mobile data and VPNs keep
  phones out.
- **A Private network in Windows.** Windows blocks devices on networks it calls
  Public. Open **Settings > Network & internet**, click your Wi-Fi (or Ethernet)
  connection, and choose **Private network**.

## Get the app

Either:

- **Download it:** on the [GitHub page](https://github.com/atrenal/karaoke-app),
  click **Code > Download ZIP**, then right-click the file and choose **Extract
  All**. Put the folder somewhere you'll find it again, like `Documents\karaoke-app`.
- **Or clone it** if you have Git: `git clone https://github.com/atrenal/karaoke-app.git`

## Start the party

Double-click **`start-windows.cmd`** in the folder. A window opens and:

1. checks Docker (and starts Docker Desktop if it isn't running),
2. finds this computer's Wi-Fi address and saves it in `.env`, so the QR code on the
   TV points phones to the right place,
3. downloads the newest version of the server (or builds it, if the download fails),
4. starts it and waits until it answers,
5. prints the TV, phone and host links, and opens the TV screen in your browser.

Windows may ask whether you really want to run a file downloaded from the internet.
Choose **Run** (or **More info > Run anyway** on a blue "Windows protected your PC"
box).

The first run downloads a few hundred MB, so give it a few minutes. After that it
takes seconds. When the window says **Ready!**, press a key to close it. The server
keeps running in the background.

From here, follow [Hosting a karaoke party](hosting-a-party.md) from step 2.

## Everyday use

- **Start or update:** double-click `start-windows.cmd` again. It updates to the
  newest version and keeps the party: room code, PIN, guests, queue and scores.
- **It starts by itself:** the server comes back whenever Docker Desktop starts. To
  have it ready after a reboot, turn on **Start Docker Desktop when you sign in** in
  Docker Desktop's settings.
- **Stop it:** in Docker Desktop, open **Containers** and stop `karaoke-party`. Or, in
  the app's folder, run `docker compose stop`.
- **Build it from your copy instead of downloading** (for example, after changing the
  code): run `start-windows.cmd -Build` from a Command Prompt in the folder.
- **Another port:** if something else already uses port 3967, add `KARAOKE_PORT=8080`
  to the `.env` file in the folder and start again.

## Settings

Settings go in a file named `.env` in the app's folder (the start script creates it).
Open it with Notepad. Each line is `NAME=value`. The useful ones:

| Setting           | What it does                                                          |
| ----------------- | --------------------------------------------------------------------- |
| `KARAOKE_PORT`    | The port phones use. Default `3967`                                   |
| `ROOM_CODE`       | A fixed room code (4 letters, no I or O), handy for a printed sign    |
| `YOUTUBE_API_KEY` | Lets guests search YouTube by song name instead of pasting links      |
| `ADMIN_PIN_HASH`  | Fixes the host PIN so nobody can choose it on the TV (see below)      |
| `PUBLIC_URL`      | The address in the TV's QR code. The start script keeps it up to date |

The full list is in the [README](../README.md#settings). Run `start-windows.cmd` again
after changing the file.

To fix the host PIN, open a Command Prompt in the folder and run:

```
docker run --rm -it karaoke-party node packages/server/scripts/hash-pin.ts
```

It asks for the PIN and prints a line starting with `scrypt$`. Add it to `.env`
inside single quotes, like `ADMIN_PIN_HASH='scrypt$16384$…'`. Without the quotes,
Docker reads the `$` signs as variables and the server won't start.

## If phones can't connect

The TV works on this computer but phones sit on "Connecting to the party…":

1. **Same Wi-Fi?** Check the phone isn't on a guest network, mobile data or a VPN.
2. **Private network?** See [Before you start](#before-you-start). This fixes it
   most of the time.
3. **Right address?** The address in the QR code should match this computer's
   "IPv4 Address" in `ipconfig`. If it doesn't, run `start-windows.cmd` again. If you
   have more than one network adapter, set `PUBLIC_URL=http://<that address>:3967` in
   `.env` yourself.
4. **Firewall.** When Docker Desktop first asked to get through the Windows firewall,
   it needed **Private networks** ticked. To allow the port by hand, open PowerShell
   as administrator and run:

   ```powershell
   New-NetFirewallRule -DisplayName "Karaoke Party" -Direction Inbound -Protocol TCP -LocalPort 3967 -Action Allow -Profile Private
   ```

   Third-party antivirus with its own firewall needs the same exception.

## Other problems

- **"Docker Desktop is not installed"** even though it is: restart the computer once
  after installing, so the `docker` command is found.
- **"Docker is installed but not running":** open Docker Desktop and wait for
  **Engine running**. If it's stuck, Docker Desktop's **Troubleshoot** page has a
  restart button.
- **The build or download fails:** check the internet connection and that the disk
  isn't full, then run it again. The message just above the error usually says why.
- **Anything else:** run `docker compose logs karaoke-party` in the folder, or use
  **Copy logs** on the host page's Party tab.
