# Dive Party

A Chrome extension that adds a small party panel to the Krillion daily dive. You and your friends join the same room, and while you play, each person's panel shows how many prompts everyone has finished, which tier they landed on each one, and how deep they are. Answers stay hidden until all of you finish, and then the panel shows every answer side by side.

The extension doesn't change the game. It only reads what's already on your screen.

## Files

| File | What it does |
|---|---|
| `manifest.json` | Tells Chrome what the extension is and that it runs on krillion.io |
| `reader.js` | Reads the Krillion page: the dive phase, the tier you just got, and the end screen |
| `content.js` | The panel you see, plus sending your progress to the room and reading everyone else's |
| `background.js` | Talks to the Firebase database for the panel |
| `config.js` | Holds your Firebase database URL |
| `database.rules.json` | The database rules to paste into Firebase |

## One-time setup (you, about 10 minutes)

### 1. Make the database
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. Click **Create a project**. Name it something like `dive-party`. You can turn off Google Analytics.
3. In the left menu, open **Build → Realtime Database** and click **Create Database**.
4. Pick the **United States** location, choose **Start in locked mode**, and click **Enable**.
5. Open the **Rules** tab, delete what's there, paste everything from `database.rules.json`, and click **Publish**.
6. At the top of the **Data** tab, copy the database URL. It looks like `https://dive-party-xxxxx-default-rtdb.firebaseio.com`.

### 2. Add the URL
Open `config.js` and replace the placeholder URL with yours. Keep the quotes.

### 3. Load the extension
1. In Chrome, go to `chrome://extensions`.
2. Turn on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and pick this `dive-party` folder.
4. Open https://krillion.io. The panel shows up on the right side.

## Your friends' setup (2 minutes each)

Send them this whole folder as a zip, **with your URL already in `config.js`**. Each of them unzips it and does step 3 above.

## Playing

1. One person types their name and clicks **Make a room**, then sends the 4-letter code to the group.
2. Everyone else types their name and the code, then clicks **Join**.
3. Once everyone's in, someone clicks **Start a 10 second countdown**. Everyone opens the daily dive when it says Go.
4. While you play, each row fills in one square per prompt, colored by tier, and the depth goes up.
5. When everyone finishes, the panel shows every prompt with each person's answer and points. If someone drops out, anyone who's finished can click **Show answers now**.

You can drag the panel by its top bar, and **Hide** shrinks it to a small tab.

## Good to know

- A room only lasts for one day's dive, because Krillion starts a new dive at midnight Eastern.
- The panel only tracks the daily dive, not Unlimited or themed packs.
- Your answers never leave your computer until you've finished all 7 prompts.
- If Krillion changes how its page is built, the panel may stop updating. The fix is usually a small change in `reader.js`.
- After you edit any file, click the reload icon on the extension's card in `chrome://extensions`, then refresh krillion.io.
