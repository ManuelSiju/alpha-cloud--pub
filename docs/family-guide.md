# Alpha Cloud for family members

How to install the Alpha Cloud app on your Android phone and use it. The person who runs your family's server sends you three things: a **Tailscale invite** (by email), the **Alpha Cloud APK** file, and the **server address**.


You need:
- An Android phone (Android 5.0 or newer).
- The **Alpha Cloud APK** file, which the person who runs your server sends you.
- A **Tailscale invite** from them, sent by email.
- The **server address**, which looks like `alpha-server.your-tailnet.ts.net`.

## 1. Install Tailscale and connect

1. Open the email invite and accept it.
2. Install **Tailscale** from the Google Play Store.
3. Open it and sign in with **the same email the invite was sent to**.
4. Tap **Connect**, and allow the VPN request.

✅ Tailscale should say **Connected**. Leave it on; it uses very little battery.

## 2. Install Alpha Cloud

1. Open the APK file you were sent (for example, from Downloads or WhatsApp).
2. If Android says installing apps from this source isn't allowed, tap **Settings**, turn on **Allow from this source**, and go back.
3. Tap **Install**, then **Open**.

> If Google Play Protect warns about an unknown app, tap **More details → Install anyway**. It's shown for any app that isn't from the Play Store.

## 3. Connect and create your PIN

1. Type the **server address** (for example `alpha-server.your-tailnet.ts.net`) and tap **Connect**. Type the name exactly as you got it, not a number like `100.x.x.x` or `192.168.x.x`.
2. Create a **4-digit PIN** and enter it again to confirm.
3. A short one-time setup follows: turn on fingerprint or face unlock if you like, and pick a theme (Dark, Light or System). It is never shown again.

You're in. There is no password: your Tailscale account is your login, and your 4-digit **app PIN** unlocks the app on this phone. Fingerprint or face is just a shortcut for that PIN (if it fails, tap **Use app PIN**); your phone's own screen-lock PIN is never asked.

## Using the app

Every main screen has the same bar at the top: the **logo** (opens Account & Settings), **Search**, the **bell** (notifications) and **your initials** (Account & Settings). The bar at the bottom has **Home · My Stash · + · Family · Menu**.

| Where | What it does |
|-------|--------------|
| **Home** | Greeting, how much space is left on the server, shortcuts to Photos, Files, Family Stash and Downloads, and your latest uploads. Pull down to refresh. |
| **My Stash** | Everything you uploaded (photos, videos and documents) by day. Switch between **All**, **Photos**, **Videos** and **Docs** at the top. **All** shows your **folders** on top (tap **New folder** to make one) and the files not in a folder below; the other tabs show every photo, video or document wherever it is. Tap to view; pinch to zoom; long-press to select. |
| **Folder** | Opens from a folder card. Subfolders on top, then its files. As the owner: **+** adds photos, videos or documents straight into it, **⋮** has New folder inside, Rename and Delete folder, long-press files to Move to another folder or Take out of folder. Others in the family can open, view and download. |
| **+** | Opens the upload menu: **Camera**, **Photos & videos**, **Record video**, **Documents**, **New folder**. Inside a folder it adds to that folder. Uploading starts at once; a notification at the top of the phone shows progress, and it continues in the background and after lost connections. **View uploads** appears while files are uploading. |
| **Family** | Everyone's photos and files as one grid, grouped into Today, Yesterday, This Week and Earlier; a small badge on each shows who uploaded it. On top: a **People** row of faces found in family photos (names, or "?" / Add name), with View all, then everyone's **Folders** (same folders and contents as in their owner's My Stash, with the owner's initials). Tap a name chip to see one member's uploads and folders. |
| **Menu** | Your profile card and **Settings** (the same page as tapping your picture: account, security, appearance, sign out), the **Recycle Bin**, **Shared links**, **Disks** (only on servers set up for plug-in disks), your **family members** (tap someone to see their uploads), **Admin** (admins only: Admin Panel and Activity Log), and **Help & support**. |
| **Disks** | Only on servers with the plug-in disk helper. USB disks plugged into the server: space, who is using them, last backup, and a **progress bar** while a backup or import runs. **Browse**, **Back up** (admins), **Safely unplug**, **Format…** (admins, type the disk name). A disk stays connected, read-only, until someone taps Safely unplug. |
| **Disk folder** | Read-only. The button next to "read-only" switches **List · Large tiles · Tiles · Small tiles** (remembered). Photos (HEIC too) and videos show previews. Tap a photo for full screen: swipe or arrows, pinch or double-tap to zoom, **Download** (the original) or **Import**. Long-press to select several, then **Import**; **Import folder** copies the whole folder. Copies go to My Stash → "Imported from disk – <date>"; files already in the cloud are marked and skipped. |

- **Select several items:** long-press a photo or file, tap others, then tap **⋮** for Download, Share, **Move to folder** or Delete. **Select All** picks everything shown.
- **Download:** saves to **Downloads/Alpha Cloud** through Android's download manager, with its own progress notification. It finishes even if you close the app.
- **Delete:** your own uploads from **My Stash** (and the viewer opened from there). Deleted files go to the **Recycle Bin** (Menu) for 30 days on the server: restore them, or delete forever. Every delete also shows an **Undo** button. The **Family Stash** is managed by admins: only admins see Delete there, in Search and in People. Admins can delete anything.
- **Phone storage:** the app keeps no extra copies. Temporary copies made for uploading are deleted once a file is uploaded (they are kept only while a failed upload can still continue). Photos and videos taken from **+ → Camera** are also saved to your phone's gallery. Thumbnails are cached by the app and limited in size.
- **Notifications permission:** the first upload asks to allow notifications. If you say no, uploads still work, you just don't see the progress notification.
- **Documents:** My Stash → **Docs**, or Home → **Files**.
- **Share link (public, with PIN):** on a photo or video (bottom bar or ⋮), on selected items (⋮), or on a folder (⋮ or long-press). A half-height sheet asks how long the link works (15 min, 30 min, 1 hour, 2 hours), then shows the link and a **6-digit PIN once**, with Copy (the PIN is hidden from clipboard previews on Android 13+), **Share link** and **Send PIN** buttons; send them separately. Members share their own items; in the Family Stash only admins see Share link. Needs `make funnel` on the server once.
- **Shared links (Menu):** your links, active first, with time left and how often they were opened; tap or long-press to **Withdraw**. Admins switch to **Everyone** to see and withdraw any family member's links, or long-press a link entry in the Activity Log (filter **Link**).
- **Server health (Admin Panel):** live CPU, RAM and storage figures from the server, refreshed every 10 seconds.
- **Folders:** long-press a folder card for Open, Add files, Rename, Delete folder. Deleting a folder moves its files to the Recycle Bin (restore puts them back at the top of My Stash). If a folder is deleted while files are still uploading into it, those files fail with "… was deleted. Retry to upload it to My Stash"; Retry sends them to My Stash. Moving files shows an **Undo** button.
- **People (faces):** in **Family**, the round faces on top. Like Google Photos: frequent unnamed faces get a **"Who is this?"** card; faces seen only once stay under "Show more". On a person's page, tap the name to rename, or **⋮** for This is me, Same person as… (merge), Hide. Long-press a wrong photo → **Not this person**. Names are shared with the family and work in Search. Photos are never copied; a person's page is just a view of the family photos they're in.
- **Search:** tap the search bar. It searches **everyone's** files, not just yours: by file name, by who uploaded it ("Mom"), and by named faces (photos with Grandma in them). Named people also show as a row at the top. Filter by type, date (Today, This week, This month, in your local time) and **Only mine**; sort by date, name or size; **Clear filters** resets everything.
- **Change your PIN:** tap the logo → **Security** → **Change PIN**.
- **When the app locks:** only after you leave it for longer than the time set in Settings → Security → **Lock after leaving the app** (30 seconds unless you change it). Opening the camera, gallery or file picker from the app never locks it.
- **Pop-up messages:** short messages at the bottom disappear after 2–2.5 seconds (4 seconds when they have a button, or for errors). Swipe one sideways to dismiss it sooner.
- **Server notifications** (disk plugged in, backup finished, storage almost full…) arrive while the app is open: once as a pop-up message and under the **bell** until handled. Nothing shows on the lock screen while the app is closed.
- **Theme and text size:** Settings → **Appearance**. Text size is Small, Normal or Large; the app ignores the phone's own font-size setting so layouts stay tidy.

## Problems?

| Message or problem | What to do |
|--------------------|-----------|
| "Cannot reach the server" | Open Tailscale and make sure it says **Connected**. Check the address for typos. |
| "Tailscale did not say who you are" | Use the `…ts.net` address from the person who runs the server, not a number like `100.x.x.x`. |
| "Too many attempts. Try again in …" | Wait for the countdown. Each further wrong PIN makes the wait longer. |
| Forgot your PIN | Ask the person who runs the server to reset it. You then create a new one. |
| A screen or button described here is missing | Your server doesn't have that optional feature (for example plug-in disks or qBittorrent). The app hides what the server can't do. |
| Photos show grey boxes | The server may be busy making previews. Pull down to refresh. |
| It asks for my PIN too often | Settings → Security → **Lock after leaving the app**, and pick a longer time. |
| "Camera blocked" | Tap **Open Settings** and allow the camera for Alpha Cloud. |
| An upload failed | Each piece is retried automatically. If it still fails, tap the retry arrow next to that file in **+**: it continues from where it stopped and never creates a duplicate. Lost-connection failures also continue by themselves the next time you open the app. |
| No upload notification | Allow notifications for Alpha Cloud in the phone's Settings → Apps → Alpha Cloud → Notifications. |
| New photos show grey for a moment | The server makes previews just after the upload. They appear within seconds. |
| A disk plugged into the server doesn't show up | Open the app and wait half a minute, then check Menu → **Disks**. Still nothing: the person running the server runs `make doctor` (it says whether plug-in disks work on that server) and `journalctl -u alpha-diskd`. |
| A photo on a disk shows only an icon | RAW camera files have no preview; Download it instead. |
| "Enter your PIN in the app to continue" errors after a server update | The app is older than the server. Install the new APK. |
| People stays empty | Face grouping runs on the server after each upload. For older photos, an admin can use Admin Panel → **Scan photos for faces**. If still empty, the server needs `make models`. |
