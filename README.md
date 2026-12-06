# Quick Vote

Ranked-choice voting for classes, clubs, teams and events. No accounts. No app to install.

Quick Vote lets a group choose between options fairly. Each voter ranks the choices: first, second, third. The app then counts the votes with *instant runoff*, and shows every round, so everyone can see how the winner came about.

Use it to choose:
- a class project topic, a field trip or a party menu;
- a name for a team, a club or a product;
- a date, a venue or a prize.

## Why ranked-choice?

With a normal vote, each person picks one option. Similar options split the vote, and the winner can be a choice that most people did not want.

With ranked-choice voting, a voter says which option they like best, and which they like next. If the voter's first choice cannot win, the vote moves to the voter's next choice. The winner is an option that a majority of voters can accept. A voter never has to guess a "safe" choice.

**Example.** Twelve voters, three options. The first-choice votes are Pizza 5, Pasta 4 and Tacos 3. Nobody has more than half (7). Tacos has the fewest, so Tacos is out. The three voters who chose Tacos first all ranked Pasta second, so their votes move to Pasta. Pasta now has 7 of 12 and wins, even though Pizza had the most first-choice votes. The round-by-round view shows each step.

## How a poll works

Quick Vote runs on a server that you control, so the poll and the votes are stored in one place.

1. **Set up once.** Run the server with **Docker or Podman** ([DOCKER.md](DOCKER.md)) on your own machine, or on **Cloudflare** ([INSTALLING.md](INSTALLING.md)). During setup you choose an **admin password** (the `CREATE_CODE` setting, for example in the Docker `.env` file).
2. **Make the poll.** Open the site, for example `http://localhost:8080`. Enter the admin password on the home screen. Then enter the question, the choices (2 to 100, each with an optional picture and no limit on the length of its name), and how many choices each voter may rank.
3. **Share the P-link.** After you create the poll, the site shows a **P-link** (`#/p/...`). Send it to everyone who should vote. The home page lists all polls on the server, with their state, so you can always find the links again.
4. **Vote.** Each voter opens the P-link on any device, enters their **name** (required), taps the choices in order, and presses **Cast my vote**. A voter with no signal can still vote: the vote is saved on the device and sends by itself when the signal returns. The page says plainly when votes are only on the device.
5. **Watch and manage.** The admin page shows the results and every response (name and ranking). You can **edit or delete** any response. Press **Close vote** when voting is done; the poll can be **reopened** later. Press **Finalise results** to lock the poll.
6. **Share the results.** On a finalised poll, tick **share the results** to publish a public results link (`#/results/...`). The public page shows the count only, never the names.

## What it can do

- **Up to 100 choices** per poll, each with an optional picture and no limit on the name length.
- **A required name** on every vote. The name is stored with the vote and is visible to the admin only.
- **Round-by-round results** with a bar for each choice, so the count is easy to follow.
- **Offline voting.** Votes are kept on the device and sent when the signal returns.
- **Close, reopen, finalise.** A closed poll accepts no new votes, but votes cast before the close still count when they arrive late. Reopening makes the poll accept votes again. Finalising locks the poll.
- **Admin management of responses.** See, change and delete individual votes at any time before the poll is final.

## Privacy

- A ballot holds the voter's name and the ranking. The name is visible only to the admin, on the admin page of that server. The public results link never shows names.
- The server does not keep the cast time of a ballot. It uses the time once, to decide whether the ballot came before the poll closed.
- The admin password and the per-poll admin keys are stored on the server only as hashes. The admin password also opens the admin page of every poll on that server, so keep it private.
- The app has no tracking and no accounts. The pages load two fonts from Google Fonts. You can remove the font links in the HTML pages.

Anyone who has the P-link can vote, and the app does not stop one person from voting twice. The admin watches the response list, as at a real polling station.

## Limits

- Counts are instant-runoff. Other methods (Borda, Condorcet) are not offered.
- A voter needs a signal when they first open the P-link, and to send the vote. The vote can wait on the device in between.
- Instant runoff settles a tie for last place by looking at earlier rounds. If all earlier rounds are equal, the last choice in the poll list is out. [DEVELOPING.md](DEVELOPING.md) has the exact rule.

## More

- [How ranked-choice voting works](ranked-choice-voting.html): a short guide with an example, for voters and teachers.
- [DOCKER.md](DOCKER.md): run the server with Docker or Podman on your own machine, for example for a school-wide vote.
- [INSTALLING.md](INSTALLING.md): set up the server on Cloudflare, step by step.
- [DEVELOPING.md](DEVELOPING.md): how the code works, how to run the tests, and how to contribute.

## Licence

Quick Vote is open source under the [MIT licence](LICENSE).
