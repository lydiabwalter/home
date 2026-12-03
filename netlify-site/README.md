# Galley Draft: Netlify site

A kitchen and room planner. Family and friends create their own username and password, and their designs save to their own account. People can also open and save design files on their own devices.

## What's in this folder

| Path | What it is |
|---|---|
| `src/galley-draft.html` | The planner itself (edit this one) |
| `src/login.html` | The sign-in / create-account page |
| `build.mjs` | Turns `src/` into the finished site in `public/` (Netlify runs it for you) |
| `public/` | The finished site |
| `netlify/functions/api.mjs` | The small server: accounts, passwords, saved designs |
| `netlify.toml`, `package.json` | Netlify settings |

Accounts and designs are stored in **Netlify Blobs**, which is built into every Netlify site, so you don't need a separate database.

## Deploy it (one time)

You need a free Netlify account. Choose **one** way to deploy:

### Option A: GitHub (easiest to keep updated)
1. Put this folder in a new GitHub repository.
2. In Netlify: **Add new project → Import an existing project → GitHub**, and pick the repository. Netlify reads `netlify.toml`, so leave the build settings as they are.
3. Do the **Settings** steps below, then go to **Deploys → Trigger deploy**.

### Option B: from your computer with the Netlify command line
1. Install Node.js (version 18 or newer), then run these commands in this folder:
   ```
   npm install
   npx netlify-cli login
   npx netlify-cli deploy --build --prod
   ```
2. Do the **Settings** steps below, then run the deploy command again.

> Dragging the folder onto Netlify Drop **won't work** for this project, because the login server has to be built.

### Settings (required)
In Netlify, go to **Project configuration → Environment variables** and add:

| Name | Value |
|---|---|
| `SESSION_SECRET` | **Required.** A long random string of 32 or more characters. It signs the login cookies. Mash the keyboard, or run `openssl rand -hex 32`. Keep it private. If you change it, everyone gets signed out. |
| `SIGNUP_CODE` | **Recommended.** An invite code, such as `smithfamily2027`. People need it to create an account, so strangers who find the link can't sign up. Share it along with the link. |
| `SIGNUP_DISABLED` | Optional. Set it to `1` to stop new accounts once everyone has joined. |

Redeploy after changing these settings.

## How saving works

**In an account (My designs)**
- Press **Save** once and the design is stored in that person's account. After that, changes save automatically within a couple of seconds.
- **Open** lists their designs and works on any device where they sign in.
- Each person sees only their own designs.

**On their own device (Open & save → On this device)**

| Browser | Open from device… | Save |
|---|---|---|
| Chrome or Edge on Windows, Mac or Chromebook | Pick any `.json` design file | **Writes the changes back into the same file.** This keeps working after a reload: the browser may ask once to allow it. |
| Same browsers: **Save to device…** | | Choose the folder and file name. Later Saves update that file. |
| Safari (iPad, iPhone, Mac), Firefox, Android | Pick any `.json` design file | These browsers don't let websites change a file in place, so Save makes a **new copy** with the same name. On iPad and iPhone, Save opens the share sheet: choose **Save to Files**, pick the same folder, and replace the old file. Other browsers save the copy to Downloads. |

The status next to Save always says where the design is saved: **Saved**, **Saved to kitchen.json** or **Unsaved changes**.

Each browser also keeps the latest work of each person on that device, so a closed tab or a dead battery doesn't lose anything.

**Without an account:** the login page has a "use it without an account" link. Device saving works the same way; there's just no My designs.

## Looking after accounts

- **Someone forgot their password:**
  1. In Netlify, open the project, then **Blobs → galley-users**.
  2. Delete the entry `u/<their username>`. Usernames are stored in lowercase.
  3. They create the account again **with the same username**, and their saved designs come back. Do this soon after deleting, because until then anyone with the invite code could take that username.
- **Changing a password:** people do this themselves. Tapping their name in the planner's toolbar opens **Change password** and **Sign out**. Changing the password signs out their other devices.
- **Too many wrong passwords:** after 5 wrong tries, that account is paused for 10 minutes.
- **Limits:** up to 500 designs per person, and up to 2 MB per design. A typical kitchen is about 20 KB.

## Changing the planner later
Edit `src/galley-draft.html`, run `node build.mjs`, and redeploy (or push to GitHub). The same file also runs inside Claude as an artifact. There, saving uses Claude's own storage instead of these accounts.

## Trying it on your computer first
```
npm install
npx netlify-cli dev
```
Then open the address it prints (usually http://localhost:8888). Add a `SESSION_SECRET` line to a `.env` file in this folder first, for example `SESSION_SECRET=any-long-random-text-of-32-or-more-characters`. Don't commit `.env` to GitHub.
