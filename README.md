# Gone Abroad app

The world starts blank. Go somewhere and it fills in: the country, the state, the city, and the hidden gems tucked inside it.

- **Globe.** Spin it, zoom in, and watch places light up. A country turns pale when you unlock it and bright state by state as you see more of it.
- **Hidden gems.** 71 real secret spots in 45 cities. You get a clue, a direction and a hot-or-cold meter. The secret opens when you're standing there.
- **Leave your own.** Drop a gem where you are. Friends see only your clue until they reach the spot.
- **Passport.** Every country gives you a stamp, and you can share a picture of your globe.
- **Trips and friends.** Post trips, like, comment, and see who has unlocked the most.

It's a plain website made for phones first: no build step and nothing to install.

## Put it online with GitHub Pages

1. Create a repository on GitHub, or open the one you already have.
2. Choose **Add file > Upload files** and drag in everything inside this folder, so that `index.html` sits at the top of the repository. Commit. If you uploaded an earlier version, this replaces it.
3. Open **Settings > Pages**. Under **Branch** pick `main` and `/ (root)`, then **Save**.
4. After a minute or two the page shows your link. Open it in Safari on your iPhone, tap **Share > Add to Home Screen**, and it runs full screen like an app.

To run it on your computer instead, run `python3 -m http.server` in this folder and open `http://localhost:8000`. Double-clicking `index.html` won't work.

## Demo mode

The app starts in demo mode. Everything works, but it's saved in one browser only and the two friends are samples. The home screen app and Safari keep separate copies, so add it to your home screen before you start checking in.

## Turn on real accounts

Accounts, friends and shared gems need a database. The app is written for [Supabase](https://supabase.com).

1. Create a Supabase project.
2. Open **SQL Editor**, paste in all of `supabase/schema.sql`, and run it once. If you already ran the schema from an earlier version, start with a new project.
3. In **Authentication > URL Configuration**, set **Site URL** to your GitHub Pages link.
4. Copy the project URL and the **publishable** key (older projects call it `anon`) into `js/config.js`. Never use the `secret` or `service_role` key: anyone can read this file.
5. Set up email. Supabase's built-in email only sends to members of your own Supabase organization, so other people won't get their confirmation link. Add your own SMTP provider under **Authentication > Emails**. While testing with people you trust, you can turn off **Confirm email** instead, but password resets still need SMTP.

Test with two accounts before inviting anyone: send a request, accept it, and check that each can see the other's globe, trips and gems.

## Privacy

- The app saves which country, state and city you unlocked, and when. It doesn't save your position.
- The one exception is a gem you leave, which keeps its exact spot. Friends see it only once they're within 150 m.
- Friends can see your places, dates, trips and gem total, but not which built-in gems you found. The database enforces this.
- Any signed-in person can look up a username and display name.
- Photos lose their hidden location data before upload.
- People can delete their account and everything in it from the Passport tab.

## Good to know

- A website can only read your location while it's open. Unlocking in the background needs a real iPhone app.
- Borders are accurate to a mile or two, so a check-in right at a border can pick the wrong side. Open the place and choose **Remove** to fix it.
- Cities are places of about 5,000 people or more, plus smaller towns in small countries.
- Some countries use larger regions where the smallest areas would be too many to collect, such as the UK, France and Italy.
- Anyone who reads `data/gems.json` can see the built-in secrets. Friends' gems are protected by the database.
- Hours and access change, so check a gem is open before a long trip. Some are places where people live.
- There is no way to report or block people yet beyond removing a friend. Add that before opening it to the public or sending it to the App Store.

## Add your own built-in gems

Add a line to `data/gems.json`. `country` is the `id` from `data/places.json`, and `r` is how close someone has to get, in metres.

## Where things are

| File | What it does |
| --- | --- |
| `js/config.js` | App name and Supabase keys |
| `js/app.js` | Screens, check-ins, gem hunting |
| `js/globe.js` | Drawing and spinning the globe |
| `js/places.js` | Works out which country, state and city you're in; map colors |
| `js/art.js` | Passport stamps, gems and icons |
| `js/store-demo.js` | Demo mode storage |
| `js/store-cloud.js` | Accounts, friends, trips and gems through Supabase |
| `sw.js` | Keeps the app working offline |
| `supabase/schema.sql` | Database tables and privacy rules |

To rename the app, change `js/config.js`, `index.html` and `manifest.webmanifest`.

## Credits

- Borders and states: [Natural Earth](https://www.naturalearthdata.com), public domain.
- Cities: [GeoNames](https://www.geonames.org), CC BY 4.0, through the all-the-cities package.
- Country names and continents: [mledoze/countries](https://github.com/mledoze/countries), Open Database License.
- Gem coordinates: Wikipedia. Clues and stories were written for this app.
- Typeface: Gabarito, SIL Open Font License.
- Bundled code licenses are in `vendor/LICENSES.txt`.
