<p align="center"><img src="build/icon.png" width="128" alt="InboxHub icon" /></p>

# InboxHub

*Formerly Chat Manager.* Upgrading keeps all your accounts and sign-ins. On Mac you can delete the old **Chat Manager** app from Applications after installing InboxHub.

A desktop app (Mac and Windows) that runs several accounts of **WhatsApp**, **Telegram**, **Microsoft Teams**, **Slack**, **Messenger**, **Facebook**, **Instagram**, **LinkedIn**, **X (Twitter)**, **Discord**, **Gmail**, **Google Chat**, **Outlook**, **Pinterest**, the freelance platforms **Upwork**, **Fiverr**, **Freelancer.com** and **Mostaql**, and **GitHub**, **GitLab** and **Behance** at the same time, plus an Android hub that opens all your chat apps from one list.
An optional **AI agent** helps answer your clients, with your own key for an AI service or a model on your computer.
Each account runs in its own isolated web session, so logins never mix.

## Install

Download the installer for Windows or Mac from the [latest release](https://github.com/ElassouliDev/InboxHub/releases/latest). If it has no file for your computer, look in the [earlier releases](https://github.com/ElassouliDev/InboxHub/releases).

The installers are not signed with a paid Apple or Microsoft publisher certificate yet, so the first time you open them your computer warns that the app is from an unknown developer. This happens only once.

**Mac**

1. Download `InboxHub-<version>-arm64.dmg` for Apple silicon (M1 and newer) or `InboxHub-<version>-x64.dmg` for Intel Macs.
2. Open the `.dmg` and drag **InboxHub** into **Applications**.
3. Open InboxHub. If macOS says it *"could not verify InboxHub is free of malware"*, click **Done**.
4. Open **System Settings → Privacy & Security**, scroll down to *"InboxHub was blocked…"* and click **Open Anyway**. Enter your password, then click **Open**.

On macOS 14 or older you can instead right-click InboxHub in Applications and choose **Open**.

**Windows**

1. Download `InboxHub-Setup-<version>.exe`. If your browser says the file *"isn't commonly downloaded"*, choose **Keep** (in Edge: **…** → **Keep** → **Show more** → **Keep anyway**).
2. Run the setup. If Windows shows *"Windows protected your PC"*, click **More info**, then **Run anyway**.
3. Follow the setup steps.

## Run it from source

```bash
npm install
node node_modules/electron/install.js   # only if npm skipped Electron's download
npm start
```

## Use it

- **+** in the sidebar (or Cmd/Ctrl+N) adds an account. Pick a service, then sign in:
  - WhatsApp: **Linked devices → Link a device**
  - Telegram: **Settings → Devices → Add Device** (or log in with your phone number)
  - Teams: your Microsoft work, school, or personal account. Company sign-in pages open inside the app. The first start can take up to a minute while Teams loads.
  - Slack: your workspace, including Google, Apple, or company sign-in.
  - Messenger, Facebook, Instagram, LinkedIn, X, Discord, Pinterest, Upwork, Fiverr, Freelancer.com, Mostaql, GitHub, GitLab: your usual login. Behance: your Adobe account. "Continue with Google/Apple" opens a small sign-in window inside the app.
  - Gmail, Google Chat: your Google account (Gmail or Google Workspace).
  - Google sign-in (Gmail, Google Chat, or "Continue with Google" anywhere): Google doesn't allow signing in inside apps ("This browser or app may not be secure"), so InboxHub doesn't try. The first time an account needs Google, it goes straight to Google Chrome, Microsoft Edge or Brave: confirm once, a normal browser window with a temporary profile opens, you sign in there, and a few seconds after you're signed in it closes by itself and you're signed in inside the app (tick **Don't ask again** to skip the confirmation next time). Gmail or Google Chat then opens, or the "Continue with Google" window finishes the sign-in to the site. The temporary profile is deleted afterwards. Once an account is signed in to Google, Google pages open inside the app with no browser. If you cancel, the account shows Google's page inside the app for the rest of the session. You can also start this yourself: right-click the account → **Sign in to Google with browser…**, then use "Continue with Google" again.
  - Outlook: your Microsoft work, school, or personal account (Outlook.com, Hotmail, Live).
  - **Other website:** any chat site that isn't in the list, by its address (https only). See [Other websites](#other-websites).
  - Links to other websites open in your normal browser.
- Click an icon, or press Cmd/Ctrl+1 to 9, to switch accounts. A small marker on each icon shows which service it is.
- **Find an account:** Cmd/Ctrl+P opens a list you can type in; Enter goes to the account. Cmd/Ctrl+K does the same unless the open page uses it itself (Slack, Discord and Teams do). Ctrl+Tab and Ctrl+Shift+Tab go to the next and previous account. InboxHub starts with the account you had open last.
- **Drag an icon** up or down to reorder the sidebar (or right-click → **Move** → Up / Down / To top / To bottom).
- **Groups:** right-click an account → **Group → New group…** (for example Work, Family or Clients). Drag accounts onto a group's name to add them, click the name to fold the group (a folded group shows its total unread count), drag the name to move the whole group, and right-click the name to add an account to it, rename it, move it up or down, or ungroup it.
- Badges show unread counts per account; the total appears on the Dock/taskbar and in the tray.
- Clicking a desktop notification jumps to the right account.
- **Reply from the notification** (WhatsApp, Telegram, Messenger, Slack, Teams, Discord): the answer is sent only when InboxHub can see that the right chat is open. If it can't be sure, nothing is sent; it tells you and keeps your text.
- **Inbox** (Cmd/Ctrl+Shift+J, or the tray at the top of the sidebar): the messages that arrived as notifications since you started InboxHub, from all accounts in one list. Search it, filter it, open a chat or reply right there, with the same rule for replies. Messages from muted accounts are listed but not counted. The list is never saved and is gone when you quit.
- **In a chat page:** right-click for copy and paste, links, pictures and spelling corrections (pages with a menu of their own show that one). Cmd/Ctrl+F finds text in the page. Spelling uses your computer's languages and English; on Windows and Linux there is no dictionary for Arabic.
- **AI agent** (Settings → AI agent): writes answers to your clients in WhatsApp, Telegram, Messenger, Slack, Teams and Discord. See [AI agent](#ai-agent).
- **Saved replies:** write answers you use often in **Settings → Saved replies**, then press Cmd/Ctrl+; to insert one in the chat. Nothing is sent until you send it.
- **Sharing:** a "Share on WhatsApp / Telegram / Facebook / X / LinkedIn" button, a `wa.me` or `t.me` link, a mail link, or a page's own **Share** button opens a list of your accounts, with the ones for that service first. Pick one and the message opens there, ready to send. Services without a way to start a message (Messenger, Slack, Teams, Discord…) get it copied so you can paste it in a chat. **Open in browser** and **Copy message** are there too.
- If an account's page doesn't load (no internet, the site is down), crashes, freezes or stays blank, a notice with **Retry now** covers it and its icon gets a red ring. InboxHub retries by itself (after 5 s, 15 s, 30 s, then every minute) and reloads right away when the internet comes back.
- **Updates:** InboxHub looks for a new version on GitHub when it starts and every 6 hours. Nothing pops up: an **Update** button appears at the bottom of the sidebar. Click it and the update downloads in the background while the button shows the progress; then click **Restart** and InboxHub installs it and opens again, with your accounts still signed in. This works on Windows and on a Mac (when InboxHub is in a folder it can write to, such as Applications); elsewhere **Update** downloads the installer in your browser. Click it while it downloads to pause, and again to continue where it stopped. Right-click the button for what's new or **Skip this version**. The same steps are in the app menu (on Mac: **InboxHub → Update to…**) and the tray menu; turn the automatic check off with **Check for Updates Automatically**.
- Hover an icon and click **×** to remove (log out) that account.
- Right-click an icon to reload, rename, recolour, **mute** (1 hour, 8 hours, 1 day, or until you unmute), group, or move it.
  A muted account shows no notifications and plays no sounds, and its unread count is left out of the total. Calls still come through.
- **Mute all notifications:** click the bell at the bottom of the sidebar, or choose **Accounts → Mute All Notifications** (Cmd/Ctrl+Shift+M) or the tray menu, to silence every account at once. Click it again to turn notifications back on. Unread counts still update (shown in grey), and calls still come through. The setting is kept after a restart.
- **New messages shake:** when a message arrives, the account's icon shakes (or its folded group). If you're in another app or InboxHub is in the tray, the Dock icon bounces (Mac) or the taskbar button flashes (Windows). Muted accounts stay still. Turn it off with **Accounts → Shake on New Messages**.
- **Videos and sound:** a video with sound, such as a reel, pauses when you open another account, the Inbox or Settings, close the window or lock InboxHub. Calls, voice messages and music go on. A speaker on an account's icon shows where sound is playing; click it to stop the sound. Turn the pausing off in **Settings → General**.
- On Windows the menus are in the window's title bar, next to the name of the account you're in; press **Alt** or **F10** to reach them with the keyboard. On a Mac they are in the system menu bar.
- The **Accounts** menu lists your accounts by name and service, under their groups, with unread counts; Cmd/Ctrl+1 to 9 switch to the first nine.
- Switch between **System**, **Light**, and **Dark** with the button at the bottom of the sidebar, from **View → Theme**, the tray menu or Settings.
  WhatsApp and Telegram follow along when their own theme setting is "System default".

### Settings

Click the gear at the bottom of the sidebar or press Cmd/Ctrl+, (comma).

- **Language:** English or Arabic (right to left), or the same as your computer. It changes at once, without reloading your accounts. The chat sites keep their own language.
- **Work hours:** choose the days and times when notifications may appear. Outside them InboxHub is quiet; calls still come through. A group can follow the same hours, have its own or be always on.
- **Backup:** saves your accounts (names, services, website addresses, colours, groups, order), your settings and your saved replies to a file, and restores them here or on another computer. The file has no messages, sign-ins or passwords, so you sign in to each account again. The app lock and what you allowed other websites to use are not in it. A website’s address is saved in a backup without the part after ? or #, so you may have to enter that part again. Restoring only adds accounts; it never removes one.
- **App lock** (under Privacy): a PIN or passphrase that hides your chats from other people at this computer. Lock with Cmd/Ctrl+L, or let InboxHub lock when the computer locks or sleeps, when you close the window, when it starts, or when nobody uses the computer for a while; on a Mac you can unlock with Touch ID. While it is locked, notifications say only "New message" and calls only "Incoming call". The lock does **not** encrypt the files on the disk. A forgotten PIN can't be recovered: it can only be removed together with all accounts on this computer.
- **Lock only some accounts:** right-click an account → **Lock** → **This account**, its group, or **All accounts**. A locked account asks for the app lock's PIN when you open it, also after a restart, while the others stay open. It still receives messages and calls, but its notifications show no text, its messages are left out of the Inbox, and its call popup doesn't say who is calling. A padlock marks it.

### AI agent

The first time InboxHub opens after it is installed, **How to enable AI** shows the steps. Later it is in Settings → AI agent.

Connect an AI service with **your own key**: Claude, OpenAI, Google Gemini, DeepSeek, Mistral, Groq, OpenRouter, xAI, Qwen and more, [Ollama](https://ollama.com) or LM Studio on this computer, or any other address that works like OpenAI's. The service charges you for what the agent uses.

- **You choose where it answers.** Each account is **Off**, **Draft** (the answer waits in the Inbox for you to send, edit or dismiss) or **Automatic** (it is sent without asking). For each account you also choose direct chats, groups or channels, and can list chats by name to always or never answer. Telegram, Messenger and Teams don't say which chats are groups, so there it is all chats or the ones you list.
- **You teach it:** write about your business, import chats you exported from WhatsApp (`.txt`) or Telegram Desktop (JSON), or try it out in a chat in Settings, correct its answers and give it rules.
- **Mail and LinkedIn: drafts only.** In Gmail, Outlook and LinkedIn InboxHub can't send for you, so the agent writes a draft for you to copy. It sees only what the notification shows: for mail, usually the sender, the subject and the first words.
- **Name and closing** (optional): give the agent a name, shown before each answer or not, and a closing that ends every answer.
- **It leaves a message to you** when it doesn't know the answer, when a client complains or asks for a person, or when a message is a photo, file or voice message. It only sees messages that arrive as notifications, and the answers sent from the Inbox or by itself.
- **Automatic answers** follow the same rule as your replies from the Inbox: nothing is sent unless the right chat is certainly open. The agent waits while you are using that account, leaves the chat to you once you have seen the message, sends at most 10 answers an hour in one chat, and goes on while InboxHub is locked. WhatsApp and other services may limit or block accounts that send automatic messages.
- **While the chat is open** (off until you turn it on): WhatsApp shows no notification for a message in the chat you are looking at, so the agent normally doesn't hear of it. With this on, in WhatsApp accounts on Automatic, it answers there too once you leave the page alone for a few seconds, unless you have answered or begun to write.
- **Voice messages** (WhatsApp, off until you turn it on): what the client says is written down, and the agent answers in writing. Choose who writes it down. **This computer**: free, and the recording stays with you; you download a speech model (Whisper) once, and can pause and resume the download. The smaller one (250 MB) took 10 to 20 seconds for a short message on a mid-range laptop, the larger one (760 MB) about a minute, with fewer mistakes in dialect. **A service** you connect with its own key (OpenAI, Groq, Mistral, DeepInfra or Together): the recording is sent to it. To get the recording InboxHub opens the chat, so it counts as read; it isn't played. Without this, voice messages are left to you. If a recording isn't clear, the agent asks the client to say it again or write it.
- **Earlier messages** (WhatsApp): on the agent's page, **Find unanswered messages** lists the chats where the client wrote last, also from before InboxHub started. Choose some, and the agent writes a draft for each; nothing is sent until you send it. InboxHub opens the chats you choose, so they count as read.
- **When the internet was away** (WhatsApp): WhatsApp doesn't tell of messages that came in the meantime, so InboxHub compares the chat list before and after, and the agent answers what is new as you chose for the account. After more than two hours it only writes drafts. Messages that came while InboxHub was closed aren't found this way: use **Find unanswered messages**. You can turn this off in Settings.
- **Its own page:** while the agent is on for an account, a button under the Inbox in the sidebar opens it. **Today** shows the chats the agent left for you, which the button also counts, and your open tasks. **Reports** and **Ask AI** are there too. If you turn the agent off, saved reports still open from Settings → AI agent.
- **Reports:** for each client, what they want and how far it is, the information they sent (such as a name, a phone number or a budget), what is still missing, your next step, and the open tasks. They come from the messages since InboxHub started in the chats you chose for the agent and, if you like, the chats you imported. Tick off tasks as you finish them; they stay after a restart. The report of each day is kept (the last 60), can be made by itself at a time you choose while InboxHub is running, and can be copied, as a whole or for one client, or saved as a file.
- **Ask AI:** your own chat with the AI, for questions such as "Which clients are waiting for me?" or help with a reply. It sees the same chats and tasks as the report, sends nothing to clients, and isn't saved.
- **Privacy:** the messages the agent answers, reports on or talks with you about, and what you taught it, are sent to the service you connected. The key is encrypted with your computer's own key store. What you taught it, the tasks and the daily reports, with the information clients sent, are saved on this computer without encryption. None of it is in a backup, and removing a forgotten PIN deletes it all.

### Sleeping accounts

Each open account uses memory. Right-click one you rarely need and choose **Sleep when not used**: it is unloaded 15 minutes after you last opened it (not while it is in a call, plays sound or has a message you haven't sent). **Put to sleep now** does it at once. While an account sleeps it gets **no messages, notifications or calls**. It stays signed in, and a click wakes it.

### Other websites

**+ → Other website** adds any https address as an account with its own sign-in. Unlike the built-in services, such a site has to ask before it may show notifications, use the microphone or camera, share your screen or read the clipboard. You decide for each account and site, and can change it with right-click → **Website permissions…**.

### Runs in the background

- Closing the window keeps InboxHub running in the tray (Windows) or menu bar (Mac), so notifications and calls still arrive. Quit from the tray menu, **Cmd+Q** on Mac, or **Ctrl+Q** on Windows.
- An incoming call shows a **call popup** in the corner of the screen, like the WhatsApp and Telegram desktop apps, even while InboxHub is hidden. **Answer** opens the account and accepts the call; **Decline** rejects it without opening the app; clicking the caller opens the account; **×** hides the popup while the call keeps ringing. Answering or declining on the account's own page closes the popup too. Call windows that a service opens separately (for example Messenger calls) stay inside the app.
- **Screen sharing:** when you share your screen in a call, InboxHub asks which screen or window. Computer sound can be shared only on Windows, together with a whole screen. macOS 15 and newer show their own list. An older macOS asks once for permission: turn on InboxHub in **System Settings → Privacy & Security → Screen Recording**, then quit InboxHub and open it again.
- **Calls with a VPN:** calls use the same connection as your chats, so with a VPN on they go through the VPN. If chats work but calls still don't connect, the VPN itself is probably blocking call traffic (UDP); ask whoever runs it to allow it.
- Mac: if a chat says *"Allow microphone"* or voice messages, calls or video don't work, choose **Help → Fix Microphone and Camera Access…**, then click **Allow** when macOS asks.
- Turn on **Open at login** in Settings or the tray menu to start InboxHub quietly in the background when you sign in.

Upgrading from **Multi WhatsApp**: your accounts and logins are carried over automatically on first launch.

## Help and contact

Choose **Help → InboxHub Help** (or press **F1** on Windows) for a quick guide and contact details. Questions, ideas or problems: email **[elassoulidev@gmail.com](mailto:elassoulidev@gmail.com)**, message me on [LinkedIn](https://www.linkedin.com/in/yehia-elassouli-a47177159/), or [open an issue](https://github.com/ElassouliDev/InboxHub/issues).

## Build installers

```bash
npm run dist:mac   # dist/InboxHub-<version>-arm64.dmg
npm run dist:win   # dist/InboxHub-Setup-<version>.exe
npm run icon       # re-render build/icon.png and build/icon-win.png
```

To prepare a release, set the version in `package.json`, write `release-notes/<version>.md`, merge to `main` and run **Prepare release** under the repository's **Actions**. It builds the installers and puts them in a draft release, which nobody else sees until you publish it.

Builds are unsigned. On Mac, right-click the app and choose **Open** the first time.
On Windows, choose **More info → Run anyway** in SmartScreen.

## Android app

The `android/` folder holds a native Android **hub** (Android 8 and newer). It never signs in to anything: each account opens the **real app** on your phone, already signed in.

- **+ Add** lists every chat app installed on the phone, including dual / clone copies (Samsung Dual Messenger, Xiaomi Dual Apps…) and work-profile copies (Shelter, Island). Pick one and name it.
- Tap an account to open that exact app copy; long-press to rename, move up / down, or remove it (removing only takes it off the list).
- With **notification access** turned on, each account shows its unread count and latest message, read from that app's notifications.
- Supported: WhatsApp and WhatsApp Business, Telegram, Teams, Slack, Messenger, Facebook, Instagram, LinkedIn, X, Discord, Gmail, Google Chat, Outlook, Signal, Viber.
- Several WhatsApp numbers: WhatsApp's own **Add account** (Settings → arrow next to your name), WhatsApp Business, the phone's dual-apps feature, or a work profile. Two accounts inside the same WhatsApp app share its notifications, so their unread counts are combined.

Build it (needs Android Studio's SDK and Java 17):

```bash
cd android
gradle assembleRelease   # app/build/outputs/apk/release/app-release.apk
```

Release builds are signed with the key in `~/.android/chat-manager-release.properties` when it exists (keep that key safe: updates only install over a build signed with the same key), otherwise with the debug key.

## Disclaimer

This is an independent project and is not affiliated with or endorsed by any of the services it hosts (WhatsApp, Meta, Telegram, Microsoft, Slack, LinkedIn, X, Discord, Google, Pinterest, Upwork, Fiverr, Freelancer.com, Mostaql, GitHub, GitLab or Adobe Behance).
It loads each service's official website in its own separate session.

## Author

Made and maintained by **Yehia Elassouli** · [elassoulidev@gmail.com](mailto:elassoulidev@gmail.com) · [LinkedIn](https://www.linkedin.com/in/yehia-elassouli-a47177159/) · [GitHub](https://github.com/ElassouliDev)

## License

[MIT](LICENSE)
