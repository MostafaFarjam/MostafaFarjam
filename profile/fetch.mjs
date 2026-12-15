import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(await fs.readFile(path.join(here, 'config.json'), 'utf8'));
const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log('GITHUB_TOKEN is not set. Skipping fetch; sample data will be used.');
  process.exit(0);
}

const query = `query($login:String!){
  user(login:$login){
    login name createdAt avatarUrl
    followers{totalCount}
    pullRequests{totalCount}
    issues{totalCount}
    repositories(ownerAffiliations:OWNER, isFork:false, privacy:PUBLIC, first:100){
      totalCount
      nodes{
        name stargazerCount createdAt
        languages(first:10, orderBy:{field:SIZE, direction:DESC}){ edges{ size node{ name } } }
      }
    }
    contributionsCollection{
      totalCommitContributions
      restrictedContributionsCount
      contributionCalendar{
        totalContributions
        weeks{ contributionDays{ date contributionCount contributionLevel } }
      }
    }
  }
}`;

const res = await fetch('https://api.github.com/graphql', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
  body: JSON.stringify({ query, variables: { login: cfg.username } })
});
const json = await res.json();
if (!res.ok || json.errors || !json.data?.user) {
  console.error('GitHub API error:', res.status, JSON.stringify(json.errors || json).slice(0, 500));
  process.exit(1);
}
const u = json.data.user;
const levels = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const cal = u.contributionsCollection.contributionCalendar;

const langSizes = new Map();
for (const r of u.repositories.nodes)
  for (const e of r.languages.edges) langSizes.set(e.node.name, (langSizes.get(e.node.name) || 0) + e.size);

const out = {
  fetchedAt: new Date().toISOString(),
  login: u.login,
  name: u.name,
  createdAt: u.createdAt,
  stats: {
    commits: u.contributionsCollection.totalCommitContributions + u.contributionsCollection.restrictedContributionsCount,
    prs: u.pullRequests.totalCount,
    issues: u.issues.totalCount,
    stars: u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
    repos: u.repositories.totalCount,
    followers: u.followers.totalCount
  },
  calendar: {
    total: cal.totalContributions,
    weeks: cal.weeks.map(w => w.contributionDays.map(d => ({ date: d.date, count: d.contributionCount, level: levels[d.contributionLevel] ?? 0 })))
  },
  languages: [...langSizes].map(([name, size]) => ({ name, size })).sort((a, b) => b.size - a.size),
  repos: u.repositories.nodes.map(r => ({ name: r.name, stars: r.stargazerCount, createdAt: r.createdAt }))
};

await fs.mkdir(path.join(here, 'data'), { recursive: true });
await fs.writeFile(path.join(here, 'data', 'github.json'), JSON.stringify(out, null, 1));
console.log('Saved profile/data/github.json');

// Avatar: only download if there is no hand-picked profile/avatar.jpg
try {
  await fs.access(path.join(here, 'avatar.jpg'));
} catch {
  try {
    const a = await fetch(u.avatarUrl + (u.avatarUrl.includes('?') ? '&' : '?') + 's=400');
    if (a.ok) {
      await fs.writeFile(path.join(here, 'data', 'avatar.jpg'), Buffer.from(await a.arrayBuffer()));
      console.log('Saved profile/data/avatar.jpg');
    }
  } catch (e) { console.log('Could not download avatar:', e.message); }
}
