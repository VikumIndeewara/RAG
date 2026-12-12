# Running Docling locally with a tunnel

The app always has a lightweight **pypdf** processor online, hosted on
Render. For better extraction, an admin can run the **Docling** processor on
their own computer and connect it to the live app through a free Cloudflare
tunnel. While it's online and selected in the admin dashboard, new PDFs are
read with Docling. When it's off, the app automatically falls back to pypdf,
so nothing breaks.

| | pypdf (default) | Docling (this guide) |
|---|---|---|
| Runs on | Render, always on | Your computer, when you choose |
| Reads | The PDF's built-in text | Layout, tables, reading order, OCR for scanned pages |
| Headings in citations | No | Yes |
| Needs | Nothing | Docker Desktop, ~4 GB RAM for Docker, ~6 GB disk |

Use Docling for scanned notes, documents with tables, or before a large
Google Drive import. Only PDFs processed **while Docling is online** use it;
already-indexed documents keep their extractor.

---

## One-time setup (about 15 minutes)

### 1. Install Docker Desktop

Download it from https://www.docker.com/products/docker-desktop/, install it,
and start it.

- **Give Docker at least 4 GB of memory.** Docling uses 2–3 GB while
  converting a PDF. Open Docker Desktop → **Settings** → **Resources**. If
  there's a Memory slider, set it to 4 GB or more. If Docker uses WSL, create
  `C:\Users\<you>\.wslconfig` with:
  ```ini
  [wsl2]
  memory=6GB
  ```
  Then run `wsl --shutdown` and restart Docker Desktop.
- **Optional, if your C: drive is small:** move Docker's disk to another
  drive, because the image is about 4 GB. Use Docker Desktop → **Settings** →
  **Resources** → **Advanced** → **Disk image location**.

### 2. Install cloudflared

```powershell
winget install --id Cloudflare.cloudflared
```

Then close and reopen PowerShell, so the `cloudflared` command is found.

### 3. Download the Docling image

```powershell
docker pull vikumz2k/pdf-processor:latest
```

It's about 1.2 GB to download. CI publishes a new image whenever the
processor changes on `main`.

### 4. Get the two secrets

You need these the first time you start Docling:

- **`PDF_PROCESSOR_TOKEN`:** the same value as `PDF_PROCESSOR_TOKEN` in the
  app's Vercel environment (and on Render). Ask the project owner. The app
  sends this token with every request, and Docling rejects anything else.
- **`GEMINI_API_KEY`:** a Gemini API key, used to create embeddings. It must
  be from the same Google project, or at least the same model
  (`gemini-embedding-001`) as the rest of the app.

> Never commit these values, share them in chat, or put them in a screenshot.

---

## Every time you want Docling (one command)

From the repository root in PowerShell:

```powershell
.\scripts\docling.ps1 start
```

The script:

1. starts the `docling` container. The first time, it creates it and asks
   for the two secrets (or reads them from environment variables of the same
   name);
2. waits until Docling has loaded its models, which takes up to a minute or
   two;
3. opens a Cloudflare tunnel and checks that it answers;
4. prints the public URL and **copies it to your clipboard**, for example:
   ```
   Docling is online at: https://some-random-words.trycloudflare.com
   ```

Then connect it to the app:

5. Open the live site → **`/admin`** → **PDF extraction**.
6. Paste the URL into **Docling server URL**, choose **Docling**, and click
   **Save**.
7. Check the panel. It should show **Docling: Online**, and the banner should
   say **"New PDFs use Docling"**.

You can close the PowerShell window. The tunnel keeps running in the
background.

### Check or stop it

```powershell
.\scripts\docling.ps1 status   # container, local server and tunnel: online or not
.\scripts\docling.ps1 stop     # close the tunnel and stop the container
```

After `stop`, new PDFs use pypdf automatically. You don't need to change
anything in the admin dashboard, but you can switch it back to pypdf to stop
the app checking for Docling.

> **The tunnel URL changes every time it starts.** After each
> `.\scripts\docling.ps1 start`, paste the new URL into the admin dashboard.
> For a fixed URL, see [A permanent URL](#a-permanent-url-optional) below.

---

## Doing it by hand (without the script)

On macOS or Linux, or to see each step. Only the first command differs
between shells, because line continuations differ.

**macOS / Linux (bash, zsh):**

```sh
# First time only: create the container.
docker run -d --name docling --restart unless-stopped -p 8080:8080 \
  -e PDF_PROCESSOR_TOKEN="<token>" -e GEMINI_API_KEY="<key>" \
  vikumz2k/pdf-processor:latest
```

**Windows (PowerShell):**

```powershell
# First time only: create the container.
docker run -d --name docling --restart unless-stopped -p 8080:8080 `
  -e PDF_PROCESSOR_TOKEN="<token>" -e GEMINI_API_KEY="<key>" `
  vikumz2k/pdf-processor:latest
```

Then, in any shell:

```sh
# Later: start it again.
docker start docling

# Check it locally. It should show "extractor":"docling".
curl http://localhost:8080/

# Open the tunnel and keep this window open; closing it closes the tunnel.
cloudflared tunnel --url http://localhost:8080
```

Copy the `https://….trycloudflare.com` URL from the box `cloudflared`
prints, and paste it into the admin dashboard as above.

---

## Updating Docling

When a new image is published (after processor changes are merged):

```powershell
.\scripts\docling.ps1 stop
docker rm docling
docker pull vikumz2k/pdf-processor:latest
.\scripts\docling.ps1 start     # recreates the container; asks for the secrets again
```

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "Docker isn't running" | Start Docker Desktop and wait until it says *Engine running*. |
| "cloudflared isn't installed" | `winget install --id Cloudflare.cloudflared`, then open a new PowerShell window. |
| Docling never becomes ready | Run `docker logs docling`. Not enough memory is the usual cause: give Docker 4 GB+ (step 1). |
| Admin panel: **Wrong extractor** | The URL points at something that isn't Docling, for example an old image. Update the image (above). |
| Admin panel: **Offline** | The tunnel or container stopped, or the URL is old. Run `.\scripts\docling.ps1 status`, then `start`, and paste the new URL. |
| PDFs say "Docling wasn't available, so pypdf was used" | Same as Offline. A few PDFs during a restart are expected. |
| Uploads fail with 401 | The container's `PDF_PROCESSOR_TOKEN` doesn't match the app's. Recreate the container with the right token: `docker rm -f docling`, then `start`. |
| A large PDF falls back to pypdf | Cloudflare quick tunnels end requests after about 100 seconds. Very large PDFs take longer than that with Docling. |
| "The tunnel URL isn't answering yet" | New tunnels take a few seconds to register. Run `.\scripts\docling.ps1 status` after a minute. To see the exact error, set `$env:DOCLING_DEBUG = "1"` first. |
| Docker errors about a read-only file system | The disk is full. Free space, restart Docker Desktop, or move Docker's disk to another drive (step 1). |

---

## A permanent URL (optional)

Quick tunnels get a random URL each time. For a URL that stays the same:

- **ngrok:** a free account includes one static domain. Run
  `ngrok http --url=<your-domain>.ngrok-free.app 8080` instead of
  `cloudflared`.
- **Named Cloudflare tunnel:** free, but it needs a domain you own on
  Cloudflare. See Cloudflare's "Create a tunnel" guide.

Then paste the permanent URL into the admin dashboard once.

---

## Security notes

- **The tunnel URL is public.** Anyone who has it can reach your Docling
  server, but every endpoint except the health check requires
  `PDF_PROCESSOR_TOKEN`, so they can't use it.
- **Your computer processes users' PDFs** while Docling is selected. Only
  run it on a computer you trust, and stop it when you're done.
- **Keep the token out of** screenshots, chat messages, issues and commits.
  If it leaks, generate a new one and update it everywhere: Vercel, Render,
  and the Docling container.
