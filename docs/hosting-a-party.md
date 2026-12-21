# Hosting a karaoke party

This walks you through a whole night, from switching the server on to the last
song. It takes about ten minutes the first time. The screenshots come from the app
itself. Your room code won't be `KRAB` and your guests will have better names.

## What you need

- **A computer to run the server** with [Docker](https://www.docker.com/) installed.
  On Windows and macOS that's Docker Desktop; on Ubuntu the install script sets
  Docker up for you. This computer stays on for the whole party.
- **Everyone on the same network.** The server, the TV and every phone have to be on
  the same Wi-Fi (or the same router, if the server is plugged in with a cable).
  A guest Wi-Fi usually blocks devices from seeing each other, so put people on the
  main one. A phone on a VPN or on mobile data won't reach the party either.
- **A screen everyone can see** with a web browser: a smart TV, a laptop plugged into
  the TV, or the server computer itself. Chrome works best.
- **Speakers** connected to whatever shows the TV screen. The music comes out there,
  not from the phones.
- **Phones** for your guests. Nothing to install; they just open a web page.

Want people outside your home to join? That's a separate setup, in
[Letting people join from outside your home](internet-access.md). Read it before you try.

## 1. Start the server

Pick the one that matches the computer:

- **Windows:** double-click `start-windows.cmd` in the app's folder. See
  [Running it on Windows](windows.md) if this is the first time.
- **Linux:** run `./karaoke.sh start` in the app's folder. On Ubuntu and Debian it
  installs Docker the first time (see the
  [README](../README.md#day-to-day-karaokesh)).
- **Anything else with Docker:** `docker compose up -d --build`, with `PUBLIC_URL`
  set as [DOCKER.md](../DOCKER.md#quick-start) explains.

When it's ready, it prints three links. They look like this, with your computer's
address and your room code:

```
TV:     http://192.168.1.50:3967/tv?room=KRAB
Phones: http://192.168.1.50:3967/?room=KRAB
Host:   http://192.168.1.50:3967/admin?room=KRAB
```

The address and room code stay the same next time, so you can bookmark the TV link.

## 2. Put the TV screen up

Open the **TV** link in the browser on the big screen and make it full screen
(F11 on a laptop). You'll see a QR code and the room code:

![The TV waiting for the first singer, with a QR code and the room code KRAB](images/hosting/tv-lobby.png)

If the dot in the top-left corner is green and says **Connected**, the TV is talking
to the server.

## 3. Choose your host PIN (before anyone joins)

The host PIN is what lets you pause, skip and rearrange songs. Until one is set,
the first person to join gets host controls, and anyone who opens the host page can
pick the PIN. So set it now, while it's just you.

On the TV, press **H** on the keyboard. (No keyboard? Use the remote's menu key, or
arrow down to the small ⚙ in the bottom-left corner and press OK.) The host panel
slides in:

![The TV's host panel asking to choose a host PIN](images/hosting/tv-choose-pin.png)

Type 4 to 8 digits and press **Set PIN and unlock**. Don't use your bank PIN or
anything a guest could guess, like `1234`. Press **H** again (or the ✕) to close
the panel.

> **Running a server someone else set up?** If the owner put `ADMIN_PIN_HASH` in its
> settings, the PIN is already chosen. Ask them for it and skip this step.

Later, on the host page's **TVs & hosts** tab, you can untick **Ask for the host PIN**
so any TV or host page opened with the room code unlocks by itself. That's handy at
home, but then anyone who can see the room code on the TV can run the party. Leave it
on when you don't know everyone in the room. Ending the party turns it back on.

## 4. Join from your own phone

Scan the QR code on the TV with your phone's camera. The room code is already filled
in, so type your name and tap **Join the party**:

![The phone join screen with the name Sam and the room code KRAB](images/hosting/phone-join.png)

You land on the song list, the same screen every guest gets:

![The phone's Search tab with the demo song button and a list of popular songs, filtered by language and decade](images/hosting/phone-home.png)

Now make this phone your remote. Tap **Host** in the top-right corner, type your PIN
and tap **Unlock host controls**:

![The host page asking for the host PIN](images/hosting/phone-enter-pin.png)

That opens the host page. It stays unlocked on this phone for 12 hours. To get back to
the song list, tap **Phone page**; to come back, tap the link in the top-right corner
again. It won't ask for the PIN this time.

## 5. Test the sound with the demo song

Before guests arrive, make sure the speakers work. On the song list, tap
**New here? Try the demo song**. The TV shows who's up for a few seconds:

![The TV's Up next screen: Sam, Demo Song, counting down from 3](images/hosting/tv-up-next.png)

Then the song plays, 40 seconds of music with the lyrics lighting up line by line:

![The TV playing the demo song with lyrics, a progress bar and the next two singers](images/hosting/tv-song.png)

No sound? Browsers only play sound after someone clicks or presses a key on the
page. If the TV shows **Tap to turn on the music**, click it once (or press any key)
and the sound stays on for the rest of the night. Still nothing: check the TV or
laptop volume, and the slider on your host page.

When the song ends, the singer gets a score. It comes from how much the room cheered
on their phones (more on that in the next step), compared with how loud this party
usually is. Tonight nobody has cheered yet, so your test song will most likely get an
F and "No cheers, no score!". That's normal. With a couple of friends cheering, it
looks more like this:

![The TV's score screen: Sam, A-, 85 points, and who's up next](images/hosting/tv-score.png)

## 6. Let your guests in

Tell people to scan the code on the TV. That's really all they need to know. If a
camera won't scan, they can open the phone link by hand and type the room code shown
on the TV.

Once they're in, guests can:

- **Pick a popular song.** The Search tab lists popular songs, which they can narrow
  by language and decade. Typing a title or artist suggests matches as they go, and
  the button next to the search box sorts and filters the results:

  ![A guest typing "midnight": suggested artists and songs drop down under the search box](images/hosting/phone-search.png)

  Tapping a song looks for a
  karaoke video of it. If the server has a `YOUTUBE_API_KEY`, they pick a video from
  the results and it's queued. Without one, **Search YouTube for this song** opens
  YouTube's search, and they copy a karaoke video's link back into the search box:

  ![A guest's phone after tapping Mr. Brightside, with a button to search YouTube for it](images/hosting/phone-pick-song.png)

- **Sing anything on YouTube.** In the YouTube app, find a karaoke version of the song
  (one with the lyrics on screen), tap **Share**, copy the link, paste it into the
  search box and tap **Find this YouTube video**. If the server has a
  `YOUTUBE_API_KEY`, they can also type a song name and tap **Search YouTube for "…"**.
- **See where they are in line** on the **Queue** tab, and cheer on whoever is singing
  with the emoji buttons. Their cheers float up on the TV and fill the meter on its
  left, and they decide the singer's score, so tell people to tap away. They can also
  vote to skip a song nobody's enjoying.

  ![A guest's Queue tab: the song playing now, then two songs waiting, with cheer buttons on top](images/hosting/phone-queue.png)

- **Sing again** from **My Songs**, which keeps everything they've sung.

Songs take turns between singers, so someone who adds five songs in a row can't push
everyone else back. The next five songs in line are never moved, though, so in a small
group songs simply play in the order they were added.

## 7. Run the night from your phone

The host page has four tabs.

**Playback** is the remote control. Pause, skip, restart the song, drag the bar to jump
ahead, and turn the volume up or down. **Stop** ends the current song and holds the
party until you press **Play** or someone adds a song. If the TV is stuck on a song
that won't start, **Start on TV** gives it a nudge.

![The host's Playback tab while the demo song plays: Pause, Start on TV, Restart, Skip, Stop and volume](images/hosting/host-playback.png)

**Queue** shows what's coming. Use the arrows to move a song up or down (the double
arrow plays it next), or the bin to take it off. Tick **Approve songs
before they play** if you'd rather okay every song first: new songs then wait for you
here until you approve or reject them.

![The host's Queue tab with two songs, move buttons and a delete button](images/hosting/host-queue.png)

**Party** shows the room code and who's here. From here you can:

- put a message across the TV (**Announce on the TV**: "Food's here!", "Happy
  birthday!", or your own text);
- call **Last call**, which closes the queue to new songs while the waiting ones
  still play;
- **Remove** a guest, which takes their waiting songs off and signs their phone out;
- change how long the "Up next" and score screens last, switch the soundboard, Party
  DJ and song catalog on or off, and end the party.

![The host's Party tab: room code, guests online, announcements and last call](images/hosting/host-party.png)

**TVs & hosts** lists every TV screen and every device with host controls. With more
than one TV, pick which one plays the sound (the others show the same thing, muted),
and use **Show number** to tell them apart. If a phone you don't recognise has host
controls, **Remove host** takes them away; **Sign out every other host** clears
everyone but you, including devices that aren't connected right now.

![The host's TVs & hosts tab: TV 1 plays the sound; two hosts, with buttons to remove them](images/hosting/host-tvs-hosts.png)

Most of these controls are also on the TV's host panel (press **H**), handy if you're
standing next to the TV anyway.

## 8. When something goes wrong

- **A phone says "Connecting to the party…" forever.** It's not on the same Wi-Fi as
  the server. Check it isn't on the guest network, mobile data or a VPN. If no phone
  can connect at all, the server computer's firewall is probably blocking them; see
  [Windows troubleshooting](windows.md#if-phones-cant-connect) or, on Ubuntu,
  `sudo ufw allow 3967/tcp`.
- **The QR code opens the wrong address.** The server computer got a new address from
  the router. Run `start-windows.cmd` again on Windows, or `./karaoke.sh restart` on Linux,
  and it picks up the new one. Elsewhere, fix `PUBLIC_URL` in `.env` and restart. Reserving the computer's address
  in your router stops this from happening.
- **A YouTube song gets skipped straight away.** Some video owners don't allow their
  videos to play outside YouTube. Ask the guest to try a different karaoke version.
- **Ads between songs.** Sign the TV's browser into a YouTube Premium account once:
  host panel (**H**), then **Sign in to YouTube**.
- **Someone else is running the show.** On **TVs & hosts**, remove their device from
  the host list. If they know your PIN, the app has no button to change it: whoever
  runs the server sets a new one with `ADMIN_PIN_HASH`, as in
  [the remote guests guide](internet-access.md#lock-it-down-first), and restarts it.
- **Something else broke.** On the host page's Party tab, tap **Copy logs** and paste
  the report somewhere safe. It has what the server and every screen saw, with PINs and
  codes hidden.
- **The server computer restarted.** Nothing is lost. The queue, guests, PIN and scores
  are saved. Open the TV link again and the party picks up where it was.

## 9. Ending the party

On the host page, go to **Party**, scroll to the bottom and tap **End the party**. It
stops the song, clears the queue and shows every phone a "party's over" screen. Scores
and the list of songs sung are kept. Tick **Start the next party with a new room code**
if you don't want tonight's guests to be able to walk back in next time. (That box
doesn't work when the server's settings pin the code with `ROOM_CODE`.)

You can leave the server running, or stop it: on Windows, stop the `karaoke-party`
container in Docker Desktop (or run `docker compose stop` in the app's folder); on
Linux, `./karaoke.sh stop`. It starts again by itself the next time Docker does.
