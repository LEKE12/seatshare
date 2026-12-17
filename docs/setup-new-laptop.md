# Set up SeatShare on a new laptop

This guide takes a new laptop from nothing to SeatShare running in your browser, with demo drivers, passengers, a company and an admin to try. Follow it top to bottom.

- **Time:** about 45–60 minutes the first time, mostly waiting for downloads.
- **You need:** a laptop with at least **8 GB of memory** and **15 GB of free disk space**, an internet connection, and the password you use to log in to the laptop.
- **No accounts or keys needed.** In this setup every outside service (payments, SMS, ID checks, maps) is replaced by a safe fake. Nothing real is charged or sent.

There are two versions of the setup steps:
- **Part A:** Mac (Apple chip or Intel).
- **Part B:** Windows 10/11.

After either one, carry on with Part C.

> **How to run a command.** Copy the line from a grey box, paste it into the Terminal (Mac) or PowerShell (Windows) window, and press **Enter**. Wait until it finishes and you can type again before running the next one. Run each box on its own, in order.

---

## Part A: Mac

### A1. Open Terminal
Press **Cmd + Space**, type **Terminal**, and press **Enter**. Keep this window open for the whole guide.

### A2. Install Docker Desktop
Docker runs the app's database on your laptop.

1. Find out which chip your Mac has: Apple menu  → **About This Mac**. It says **Chip: Apple M…** or **Processor: Intel…**.
2. Go to **docker.com/products/docker-desktop**. Click **Download for Mac**, and pick **Apple Silicon** or **Intel** to match.
3. Open the downloaded `Docker.dmg` and drag **Docker** into **Applications**.
4. Open **Docker** from Applications. Accept the terms. You can skip signing in ("Continue without signing in").
5. Wait until the whale icon in the top menu bar stops animating. Docker is now running.
6. Check it in Terminal:
   ```bash
   docker --version
   ```
   You should see something like `Docker version 27…`.

### A3. Install Node.js
Node.js runs the app itself.

1. Go to **nodejs.org** and download the **LTS** version (22 or newer) for macOS.
2. Open the downloaded `.pkg` and click through the installer.
3. **Close Terminal and open it again**, so it can find Node. Then check:
   ```bash
   node --version
   ```
   You should see `v22…` or higher.

### A4. Install pnpm
pnpm downloads the app's building blocks.
```bash
npm install -g pnpm@10
```
If it says **permission denied** (or `EACCES`), run this instead and type your Mac password when asked. Nothing shows on screen while you type the password; that's normal.
```bash
sudo npm install -g pnpm@10
```
Check it:
```bash
pnpm --version
```
You should see `10…`.

### A5. Install Git
Git downloads the code and keeps it up to date.
```bash
git --version
```
If it prints a version, you already have Git. If a window pops up asking to install the **command line developer tools**, click **Install**, wait for it to finish, then run `git --version` again.

Now go to **Part C**.

---

## Part B: Windows 10/11

> These Windows steps follow the standard installers, but they haven't been tried on a Windows laptop yet. If a step doesn't match what you see, follow the installer's own wording, or ask for help with the exact error.

### B1. Open PowerShell
Click **Start**, type **PowerShell**, and open **Windows PowerShell**. Keep this window open.

### B2. Install Docker Desktop
1. Go to **docker.com/products/docker-desktop** and click **Download for Windows**.
2. Run the installer. Leave **Use WSL 2** ticked. Restart the laptop if it asks.
3. Open **Docker Desktop** from the Start menu. Accept the terms. You can skip signing in.
4. If it says **WSL needs updating**, open PowerShell **as administrator** (right-click → Run as administrator), run the command below, then restart Docker Desktop:
   ```bash
   wsl --update
   ```
5. Wait until Docker Desktop says **Engine running** at the bottom left. Then check it in PowerShell:
   ```bash
   docker --version
   ```

### B3. Install Node.js
1. Go to **nodejs.org** and download the **LTS** version (22 or newer) **Windows Installer (.msi)**.
2. Run it and click through. The default options are fine.
3. **Close PowerShell and open it again.** Then check:
   ```bash
   node --version
   ```

### B4. Install pnpm
```bash
npm install -g pnpm@10
```
If PowerShell says **running scripts is disabled on this system**, run this once, answer **Y**, then run the install again:
```bash
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```
Check it:
```bash
pnpm --version
```

### B5. Install Git
1. Go to **git-scm.com/download/win** and download **Git for Windows**.
2. Run the installer and keep all the default options.
3. **Close PowerShell and open it again.** Then check:
   ```bash
   git --version
   ```

Now go to **Part C**.

---

## Part C: Get SeatShare running (Mac and Windows)

### C1. Download the code
This puts the project in a folder called `seatshare` in your home folder.

**Mac:**
```bash
cd ~
```
**Windows:**
```bash
cd $HOME
```
Then, on both:
```bash
git clone https://github.com/LEKE12/seatshare.git
```
```bash
cd seatshare
```

> **No Git?** On github.com/LEKE12/seatshare, click the green **Code** button, then **Download ZIP**, and unzip it. Then `cd` into the unzipped folder: on a Mac, for example, `cd ~/Downloads/seatshare-master`. With the ZIP you'll have to download it again to get updates. Git is easier.

**Every command from here on must be run inside this `seatshare` folder.** If you close the window, open a new one and `cd` into the folder again (see "Every day" below).

### C2. Install the app's building blocks
This takes a few minutes the first time.
```bash
pnpm install
```
Warnings in yellow are fine. Only red **ERR** lines mean something went wrong.

### C3. Start the database
**Make sure Docker Desktop is open and running first.** The first time takes 5–15 minutes, because it downloads the database programs.
```bash
pnpm db:start
```
When it's done it prints a list with lines like `API URL: http://127.0.0.1:54321`.

If it ends with an error saying a container is **unhealthy** or **not ready**, wait 30 seconds and run the same command again. The first start is often slow.

### C4. Save the database settings for the app
This creates a settings file called `.env.local` that tells the app where the database is.
```bash
pnpm db:env
```

### C5. Load the demo people and trips
This empties the local database and fills it with demo data.
```bash
pnpm db:reset
```
```bash
pnpm demo:seed
```
At the end it prints the demo accounts and an invite code for the demo company.

### C6. Start the app
```bash
pnpm dev
```
Wait until it says **Ready**. **Leave this window open** while you use the app; closing it stops the app.

### C7. Open SeatShare
In Chrome, Safari or Edge, go to:

**http://localhost:3000**

Log in with any demo phone number below. The code is always **123456**; no real SMS is sent.

| Phone | Who | Try this |
|---|---|---|
| `08000000001` | Bisi Lawal, driver | Has a trip leaving soon and a weekday Ikeja → Marina trip. Start a trip on trip day. |
| `08000000002` | Chidi Eze, driver + **company admin** of Acme Ltd | Approve ride requests; open **/company** for the company portal. |
| `08000000003` | Ada Okafor, passenger, Acme Ltd staff | Search and book; tick "Company trips only" to see Acme's staff trip. |
| `08000000004` | Tola, **SeatShare admin** | Go to **http://localhost:3000/admin/queue**. The admin menu across the top has Queue, Users, Drivers, Alerts, Chat flags, Money, **Routes**, Companies and Settings. |
| `08000000005`, `08000000006` | Spare | Sign up as a brand-new user. |

**Paying:** checkout uses a fake payment page. Click **Pay (test)** to confirm a booking. No money moves.

**Two people at once:** use a normal browser window for one person and a **private/incognito** window for the other (Mac Chrome: Cmd+Shift+N; Windows Chrome: Ctrl+Shift+N).

**You're done.** 🎉

---

## Every day after that

1. Open **Docker Desktop** and wait until it's running.
2. Open Terminal (Mac) or PowerShell (Windows) and go to the project folder:
   - Mac:
     ```bash
     cd ~/seatshare
     ```
   - Windows:
     ```bash
     cd $HOME\seatshare
     ```
3. Start the database (quick after the first time):
   ```bash
   pnpm db:start
   ```
4. Start the app, then open http://localhost:3000:
   ```bash
   pnpm dev
   ```

**To stop:**
- Press **Ctrl + C** in the window running `pnpm dev`.
- Then stop the database to free up memory:
  ```bash
  pnpm exec supabase stop
  ```

**To start the demo over** (it wipes the local database):
```bash
pnpm db:reset
```
```bash
pnpm demo:seed
```

---

## Getting the latest version

When new work has been merged on GitHub, update your copy. Stop the app first (Ctrl + C), then run these one at a time inside the project folder:
```bash
git pull
```
```bash
pnpm install
```
```bash
pnpm db:start
```
```bash
pnpm db:reset
```
```bash
pnpm demo:seed
```
```bash
pnpm dev
```
`pnpm db:reset` applies any new database changes. It also wipes the local demo data, and `pnpm demo:seed` puts it back.

---

## Optional: try it on your phone
This opens the app running on your laptop on your real phone, over a secure temporary link. With the database running (C3), run:
```bash
pnpm phone
```
Scan the QR code it prints with your phone's camera, then log in with a demo number and code `123456`. Press **Ctrl + C** to stop.

- **First run:** it downloads Cloudflare's free tunnel tool, so it takes a bit longer.
- **If it can't download the tool:**
  - on a Mac with Homebrew, run `brew install cloudflared`;
  - on Windows, run `winget install --id Cloudflare.cloudflared`;
  - then try again.
- **Each run is different:** the link changes every time and only works while the command runs.
- **Who can use the link:** while it runs, anyone with the link can see and change everything in your local test database. Only share it with people you trust, and never put real customer data in it.

---

## Optional: for developers (running the tests)
You don't need these just to use the app. Run them inside the project folder with the database running.

1. One-time download of the browser used by the click-through tests:
   ```bash
   pnpm exec playwright install chromium
   ```
2. Code checks:
   ```bash
   pnpm lint
   ```
   ```bash
   pnpm typecheck
   ```
3. App tests (unit and integration):
   ```bash
   pnpm test
   ```
4. Database tests. Reset first, so they start from a clean database:
   ```bash
   pnpm db:reset
   ```
   ```bash
   pnpm db:test
   ```
5. Click-through tests, one file at a time on a fresh database, for example:
   ```bash
   pnpm db:reset
   ```
   ```bash
   pnpm exec playwright test tests/e2e/phase2.spec.ts --trace off
   ```

More commands are in the [developer reference](development.md).

---

## If something goes wrong

| What you see | What to do |
|---|---|
| `Cannot connect to the Docker daemon` or `docker: command not found` | Docker Desktop isn't running. Open it, wait until it's ready, and try again. |
| `pnpm: command not found` (or "not recognized") | Close the Terminal or PowerShell window, open a new one, and try again. If it still fails, repeat step A4 or B4. |
| `pnpm db:start` says **unhealthy** or **not ready** | Wait 30 seconds and run it again. If it keeps failing, restart Docker Desktop. |
| `pnpm db:start` says a **port is already allocated** | Another copy is still running. Run `pnpm exec supabase stop`, then `pnpm db:start` again. |
| The app page says it can't connect to the database, or login fails | Check the database is running (`pnpm db:start`), then run `pnpm db:env`, and restart `pnpm dev`. |
| `pnpm dev` says **port 3000 is in use** | Another app is using it. Close the other `pnpm dev` window. On a Mac, `lsof -i :3000` shows what's using the port. |
| "Invalid code" when logging in | Use one of the demo numbers above and the code `123456`. Other numbers need a real SMS, which is switched off here. |
| No demo users or trips | Run `pnpm db:reset`, then `pnpm demo:seed`. |
| **No space left on device** | In Docker Desktop, go to **Settings → Resources** and free space or raise the disk limit. Clearing unused Docker data also helps: `docker system prune`. Only do this if you don't use Docker for anything else; it deletes stopped containers and unused images. |
| The laptop gets slow | Stop the database when you're not using it (`pnpm exec supabase stop`), and give Docker at least 4 GB of memory in **Settings → Resources**. |

Still stuck? Copy the last 10–20 lines shown in the window (the red part matters most) and send them to whoever is helping you.

---

## What's on your laptop now (for the curious)

- **The `seatshare` folder:** all the code.
- **`.env.local`:** local settings created by `pnpm db:env`. It holds only local test keys. **Never share it, and never upload it.** It's already excluded from GitHub.
- **The Docker database:** a private database that only exists on your laptop. `pnpm db:reset` wipes it and rebuilds it.
- **The app at http://localhost:3000:** only reachable from your own laptop (unless you run `pnpm phone`).

To put SeatShare on the internet for real users, see [deploy.md](deploy.md).
