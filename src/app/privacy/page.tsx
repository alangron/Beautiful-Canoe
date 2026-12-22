import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy · Beautiful Canoe" };

export default function PrivacyPage() {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <a className="logo" href="/">
            BEAUTIFUL<span>/</span>CANOE
          </a>
        </div>
      </header>
      <section className="band">
        <div className="wrap narrow prose">
          <h1 className="pitch">Privacy</h1>
          <p>Beautiful Canoe is a free hobby project. It stores as little as it can, and never sells or shares your data.</p>

          <h2>What we store about you</h2>
          <ul>
            <li>Your email address, to send your issue and your link.</li>
            <li>Your Last.fm username, and the cities and settings you chose.</li>
            <li>
              Your top artists and albums with play counts, read from your public Last.fm profile about once a week. They
              decide what goes in your issue.
            </li>
            <li>The new artists we recommended to you each week, so you never get the same one twice.</li>
            <li>The gigs you mark &quot;I&apos;m going&quot;, and the shared editions you bookmark.</li>
            <li>If you turn on sharing, your share link and the name you chose for it.</li>
            <li>When we last emailed you, so you get one issue a week.</li>
            <li>When you confirmed your email address. Sign-ups nobody confirms are deleted after a week.</li>
          </ul>
          <p>
            We don&apos;t use trackers or analytics, and we never see your Last.fm or Spotify password. We set one cookie,
            when you open your own issue. It remembers which edition is yours, so that you can bookmark other people&apos;s,
            and it is used for nothing else.
          </p>
          <p>
            Your issue link is private to you: anyone with it can read your issue and change your settings, so don&apos;t
            share it. To let a friend read your edition, create a share link in your settings. It is off until you turn it
            on, and you can turn it off at any time. It shows your artists, some play counts and gigs in your cities, but
            never your email, your Last.fm username or the gigs you&apos;re going to.
          </p>

          <h2>Who handles it</h2>
          <ul>
            <li>Vercel hosts the site, and Supabase hosts the database.</li>
            <li>Resend sends the emails.</li>
            <li>
              Last.fm provides your listening. Skiddle, MusicBrainz, Wikipedia and music sites&apos; feeds provide gigs,
              releases, reviews and news. None of these receive your personal details.
            </li>
          </ul>

          <h2>Money</h2>
          <p>
            Some ticket links carry an affiliate tag, so Beautiful Canoe may earn a small commission if you buy. You pay
            the same price. Donations through Ko-fi help cover running costs.
          </p>

          <h2>Your choices</h2>
          <ul>
            <li>Every email has a link to unsubscribe in one click.</li>
            <li>
              Your settings page, linked from every issue, lets you change your cities or delete your account. Deleting
              removes your data straight away.
            </li>
            <li>Lost your link? Use &quot;Email me my link&quot; on the home page.</li>
          </ul>
        </div>
      </section>
    </>
  );
}
